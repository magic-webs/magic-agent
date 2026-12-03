import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { threadChoice } from "../schema/marketing";
import { isAwaitingReply } from "./inbox";
import { THREAD_SEGMENT_KEYS, type ThreadSets } from "./segments";

export const THREAD_SCAN_CAP = 4000;

export type ThreadChoice = Infer<typeof threadChoice>;

const UNASSIGNED = "unassigned";

export function hasThreadChoice(choice: ThreadChoice | undefined): boolean {
  return Object.values(choice ?? {}).some((values) => (values?.length ?? 0) > 0);
}

/** The workspace's conversations a campaign can target, newest first, bots and send-only threads left out. */
async function targetableThreads(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const rows = await ctx.db
    .query("conversations")
    .withIndex("by_workspace_lastMessageAt", (q) => q.eq("workspaceId", workspaceId))
    .order("desc")
    .take(THREAD_SCAN_CAP);
  return {
    rows: rows.filter((row) => !row.markedBot && !row.marketingOnly),
    capped: rows.length >= THREAD_SCAN_CAP,
  };
}

function inChoice(row: Doc<"conversations">, choice: ThreadChoice | undefined): boolean {
  if (!choice) return false;
  return (
    (!!row.leadStageId && (choice.stages ?? []).includes(row.leadStageId)) ||
    (row.leadTagIds ?? []).some((tag) => (choice.tags ?? []).includes(tag)) ||
    (choice.statuses ?? []).includes(row.status) ||
    (choice.assignees ?? []).includes(row.assignedMemberId ?? UNASSIGNED) ||
    (choice.agents ?? []).includes(row.activeAgentId ?? row.agentId) ||
    (!!row.channelId && (choice.channels ?? []).includes(row.channelId))
  );
}

const THREAD_TESTS: Record<string, (row: Doc<"conversations">) => boolean> = {
  awaiting_reply: (row) => isAwaitingReply(row),
  escalated_open: (row) => row.status === "escalated",
  team_handling: (row) => !!row.humanHandling,
  nudged_no_reply: (row) => (row.followUpCount ?? 0) > 0 && row.lastMessageRole !== "user",
};

/** Who each conversation-based choice of a selection reaches, by contact id. Undefined when it makes none. */
export async function loadThreadMatch(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  selection:
    | { threads?: ThreadChoice; excludeThreads?: ThreadChoice; segments?: string[] }
    | undefined
): Promise<ThreadSets | undefined> {
  const segmentKeys = (selection?.segments ?? []).filter((key) => THREAD_SEGMENT_KEYS.includes(key));
  if (!hasThreadChoice(selection?.threads) && !hasThreadChoice(selection?.excludeThreads) && !segmentKeys.length) {
    return undefined;
  }
  const sets: ThreadSets = {
    include: new Set(),
    exclude: new Set(),
    segments: Object.fromEntries(segmentKeys.map((key) => [key, new Set<string>()])),
  };
  const { rows } = await targetableThreads(ctx, workspaceId);
  for (const row of rows) {
    if (inChoice(row, selection?.threads)) sets.include.add(row.contactId);
    if (inChoice(row, selection?.excludeThreads)) sets.exclude.add(row.contactId);
    for (const key of segmentKeys) {
      if (THREAD_TESTS[key]?.(row)) sets.segments[key].add(row.contactId);
    }
  }
  return sets;
}

/** How many people each conversation-based choice would reach, for the audience picker. */
export async function threadGroupCounts(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const buckets = new Map<string, Set<string>>();
  const add = (key: string, contactId: string) => {
    let set = buckets.get(key);
    if (!set) buckets.set(key, (set = new Set()));
    set.add(contactId);
  };
  const { rows, capped } = await targetableThreads(ctx, workspaceId);
  for (const row of rows) {
    if (row.leadStageId) add(`stage:${row.leadStageId}`, row.contactId);
    for (const tag of row.leadTagIds ?? []) add(`tag:${tag}`, row.contactId);
    add(`status:${row.status}`, row.contactId);
    add(`assignee:${row.assignedMemberId ?? UNASSIGNED}`, row.contactId);
    add(`agent:${row.activeAgentId ?? row.agentId}`, row.contactId);
    if (row.channelId) add(`channel:${row.channelId}`, row.contactId);
  }
  return {
    counts: Object.fromEntries([...buckets].map(([key, set]) => [key, set.size])),
    partial: capped,
  };
}
