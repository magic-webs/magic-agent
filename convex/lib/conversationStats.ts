import type { DatabaseWriter } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { dayKey } from "./dailyStats";

export const CHANNELS = ["whatsapp", "instagram", "messenger", "rcs", "telegram", "web"] as const;
export type Channel = (typeof CHANNELS)[number];
export type ChannelCounts = Partial<Record<Channel, number>>;

type Conversation = Pick<
  Doc<"conversations">,
  | "workspaceId"
  | "agentId"
  | "activeAgentId"
  | "status"
  | "humanHandling"
  | "marketingOnly"
  | "channelType"
  | "createdAt"
>;

type Counts = Record<string, number>;

export class StatDeltas {
  agents = new Map<string, Counts>();
  total: Counts = {};
  days = new Map<string, Counts>();

  add(conversation: Conversation, sign: 1 | -1) {
    const resolved =
      conversation.status !== "escalated" && !conversation.humanHandling ? 1 : 0;
    const holder = conversation.activeAgentId ?? conversation.agentId;
    bump(entry(this.agents, holder), { conversations: sign, resolved: sign * resolved });
    bump(this.total, { conversations: sign, resolved: sign * resolved });
    if (conversation.marketingOnly) return;
    const channel = `channel:${channelOf(conversation.channelType)}`;
    bump(this.total, { [channel]: sign });
    bump(entry(this.days, dayKey(conversation.createdAt)), {
      conversations: sign,
      escalated: conversation.status === "escalated" ? sign : 0,
      [channel]: sign,
    });
  }
}

export function channelOf(type: string | undefined): Channel {
  return (CHANNELS as readonly string[]).includes(type ?? "") ? (type as Channel) : "web";
}

export function channelsFrom(counts: ChannelCounts | undefined): Record<Channel, number> {
  const out = {} as Record<Channel, number>;
  for (const channel of CHANNELS) out[channel] = counts?.[channel] ?? 0;
  return out;
}

function entry(map: Map<string, Counts>, key: string): Counts {
  let row = map.get(key);
  if (!row) map.set(key, (row = {}));
  return row;
}

function bump(target: Counts, delta: Counts) {
  for (const [key, value] of Object.entries(delta)) {
    if (value) target[key] = (target[key] ?? 0) + value;
  }
}

const nonZero = (counts: Counts) => Object.values(counts).some((value) => value !== 0);
const plus = (current: number | undefined, delta: number | undefined) =>
  Math.max(0, (current ?? 0) + (delta ?? 0));

function shiftChannels(current: ChannelCounts | undefined, delta: Counts): ChannelCounts {
  const next: ChannelCounts = { ...current };
  for (const channel of CHANNELS) {
    const change = delta[`channel:${channel}`];
    if (change) next[channel] = plus(next[channel], change);
  }
  return next;
}

export async function applyStatDeltas(
  db: DatabaseWriter,
  workspaceId: Id<"workspaces">,
  deltas: StatDeltas
) {
  for (const [agentId, delta] of deltas.agents) {
    if (!nonZero(delta)) continue;
    const row = await db
      .query("agentStats")
      .withIndex("by_agent", (q) => q.eq("agentId", agentId as Id<"agents">))
      .unique();
    if (row) {
      await db.patch(row._id, {
        conversations: plus(row.conversations, delta.conversations),
        resolved: plus(row.resolved, delta.resolved),
      });
    } else {
      await db.insert("agentStats", {
        workspaceId,
        agentId: agentId as Id<"agents">,
        replies: 0,
        latencyTotalMs: 0,
        latencyCount: 0,
        conversations: plus(0, delta.conversations),
        resolved: plus(0, delta.resolved),
      });
    }
  }

  if (nonZero(deltas.total)) {
    const row = await db
      .query("conversationTotals")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    const next = {
      conversations: plus(row?.conversations, deltas.total.conversations),
      resolved: plus(row?.resolved, deltas.total.resolved),
      channels: shiftChannels(row?.channels, deltas.total),
    };
    if (row) await db.patch(row._id, next);
    else await db.insert("conversationTotals", { workspaceId, ...next });
  }

  for (const [day, delta] of deltas.days) {
    if (!nonZero(delta)) continue;
    const row = await db
      .query("dailyStats")
      .withIndex("by_workspace_day", (q) => q.eq("workspaceId", workspaceId).eq("day", day))
      .unique();
    const next = {
      conversations: plus(row?.conversations, delta.conversations),
      escalated: plus(row?.escalated, delta.escalated),
      channels: shiftChannels(row?.channels, delta),
    };
    if (row) await db.patch(row._id, next);
    else {
      await db.insert("dailyStats", {
        workspaceId,
        day,
        messages: 0,
        latencyTotalMs: 0,
        latencyCount: 0,
        ...next,
      });
    }
  }
}

export async function trackConversation(
  db: DatabaseWriter,
  before: Conversation | null,
  after: Conversation | null
) {
  const deltas = new StatDeltas();
  if (before) deltas.add(before, -1);
  if (after) deltas.add(after, 1);
  await applyStatDeltas(db, (after ?? before)!.workspaceId, deltas);
}
