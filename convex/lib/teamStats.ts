import type { DatabaseWriter } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { dayKey } from "./dailyStats";

type Conversation = Pick<
  Doc<"conversations">,
  | "workspaceId"
  | "agentId"
  | "activeAgentId"
  | "status"
  | "marketingOnly"
  | "createdAt"
  | "repliedMemberIds"
  | "assignedMemberId"
  | "assignedAt"
  | "escalatedAt"
  | "firstTeamReplyAt"
  | "closedAt"
  | "closedByMemberId"
>;

type Counts = Record<string, number>;

const NUMBER_FIELDS = [
  "started",
  "teamReplied",
  "waiting",
  "escalated",
  "escalationUnassigned",
  "escalationAssigned",
  "escalationResolved",
  "escalationReturned",
  "assigned",
  "assignedClosed",
  "resolved",
  "responseMsTotal",
  "responseCount",
] as const;

const AI_PREFIX = "ai:";

export class TeamDeltas {
  buckets = new Map<string, Counts>();

  private bump(day: string, memberId: Id<"teamMembers"> | undefined, delta: Counts) {
    const key = `${day}|${memberId ?? ""}`;
    let row = this.buckets.get(key);
    if (!row) this.buckets.set(key, (row = {}));
    for (const [field, value] of Object.entries(delta)) {
      if (value) row[field] = (row[field] ?? 0) + value;
    }
  }

  add(conversation: Conversation, sign: 1 | -1) {
    if (conversation.marketingOnly) return;
    const replied = (conversation.repliedMemberIds?.length ?? 0) > 0;
    const escalatedNow = conversation.status === "escalated";
    const aiOnly = !replied && !escalatedNow;
    const holder = conversation.activeAgentId ?? conversation.agentId;
    this.bump(dayKey(conversation.createdAt), undefined, {
      started: sign,
      teamReplied: replied ? sign : 0,
      waiting: escalatedNow && !replied ? sign : 0,
      [`${AI_PREFIX}${holder}`]: aiOnly ? sign : 0,
    });

    if (conversation.escalatedAt !== undefined) {
      this.bump(dayKey(conversation.escalatedAt), undefined, {
        escalated: sign,
        escalationUnassigned: escalatedNow && !conversation.assignedMemberId ? sign : 0,
        escalationAssigned: escalatedNow && conversation.assignedMemberId ? sign : 0,
        escalationResolved: conversation.status === "closed" ? sign : 0,
        escalationReturned: conversation.status === "open" ? sign : 0,
      });
    }

    if (conversation.assignedMemberId && conversation.assignedAt !== undefined) {
      const responded =
        conversation.firstTeamReplyAt !== undefined &&
        conversation.firstTeamReplyAt >= conversation.assignedAt;
      this.bump(dayKey(conversation.assignedAt), conversation.assignedMemberId, {
        assigned: sign,
        assignedClosed: conversation.status === "closed" ? sign : 0,
        responseCount: responded ? sign : 0,
        responseMsTotal: responded
          ? sign * (conversation.firstTeamReplyAt! - conversation.assignedAt)
          : 0,
      });
    }

    if (
      conversation.status === "closed" &&
      conversation.closedByMemberId &&
      conversation.closedAt !== undefined
    ) {
      this.bump(dayKey(conversation.closedAt), conversation.closedByMemberId, {
        resolved: sign,
      });
    }
  }
}

const plus = (current: number | undefined, delta: number | undefined) =>
  Math.max(0, (current ?? 0) + (delta ?? 0));

export async function applyTeamDeltas(
  db: DatabaseWriter,
  workspaceId: Id<"workspaces">,
  deltas: TeamDeltas
) {
  for (const [key, delta] of deltas.buckets) {
    if (!Object.values(delta).some((value) => value !== 0)) continue;
    const [day, member] = key.split("|");
    const memberId = (member || undefined) as Id<"teamMembers"> | undefined;
    const row = await db
      .query("teamDailyStats")
      .withIndex("by_workspace_and_day_and_memberId", (q) =>
        q.eq("workspaceId", workspaceId).eq("day", day).eq("memberId", memberId)
      )
      .unique();

    const next: Partial<Doc<"teamDailyStats">> = {};
    for (const field of NUMBER_FIELDS) {
      if (delta[field]) next[field] = plus(row?.[field], delta[field]);
    }
    const aiKeys = Object.keys(delta).filter((field) => field.startsWith(AI_PREFIX));
    if (aiKeys.length) {
      const aiSolved = { ...row?.aiSolved };
      for (const field of aiKeys) {
        const agentId = field.slice(AI_PREFIX.length);
        const value = plus(aiSolved[agentId], delta[field]);
        if (value) aiSolved[agentId] = value;
        else delete aiSolved[agentId];
      }
      next.aiSolved = aiSolved;
    }

    if (row) await db.patch(row._id, next);
    else await db.insert("teamDailyStats", { workspaceId, day, memberId, ...next });
  }
}

export async function trackTeamStats(
  db: DatabaseWriter,
  before: Conversation | null,
  after: Conversation | null
) {
  const deltas = new TeamDeltas();
  if (before) deltas.add(before, -1);
  if (after) deltas.add(after, 1);
  await applyTeamDeltas(db, (after ?? before)!.workspaceId, deltas);
}
