// One-off data moves. Each is safe to run twice.
//
//   npx convex run migrations:teamStats

import { v } from "convex/values";
import { internalMutation } from "./functions";
import { internal } from "./_generated/api";
import { applyTeamDeltas, TeamDeltas } from "./lib/teamStats";

const WORKSPACE_BATCH = 20;
const CONVERSATION_STATS_BATCH = 200;

export const deskStamps = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("conversations")
      .paginate({ numItems: 200, cursor: args.cursor ?? null });
    for (const row of page.page) {
      if (row.status === "closed" && row.closedAt === undefined) {
        await ctx.db.patch("conversations", row._id, {
          closedAt: row.lastMessageAt,
          closedByMemberId: row.assignedMemberId ?? row.repliedMemberIds?.at(-1),
        });
      } else if (row.status === "escalated" && row.escalatedAt === undefined) {
        await ctx.db.patch("conversations", row._id, {
          escalatedAt: row.assignedAt ?? row.lastMessageAt,
        });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.deskStamps, {
        cursor: page.continueCursor,
      });
    }
  },
});

export const teamStats = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("workspaces")
      .paginate({ numItems: WORKSPACE_BATCH, cursor: args.cursor ?? null });
    for (const workspace of page.page) {
      await ctx.scheduler.runAfter(0, internal.migrations.teamStatsForWorkspace, {
        workspaceId: workspace._id,
        cursor: null,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.teamStats, {
        cursor: page.continueCursor,
      });
    }
    return { workspaces: page.page.length, done: page.isDone };
  },
});

const TEAM_STATS_RESET_BATCH = 500;

export const teamStatsForWorkspace = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    startedAt: v.optional(v.number()),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const startedAt = args.startedAt ?? Date.now();
    if (args.cursor === null) {
      const stale = await ctx.db
        .query("teamDailyStats")
        .withIndex("by_workspace_and_day", (q) => q.eq("workspaceId", args.workspaceId))
        .take(TEAM_STATS_RESET_BATCH);
      for (const row of stale) await ctx.db.delete(row._id);
      if (stale.length === TEAM_STATS_RESET_BATCH) {
        await ctx.scheduler.runAfter(0, internal.migrations.teamStatsForWorkspace, {
          workspaceId: args.workspaceId,
          startedAt,
          cursor: null,
        });
        return;
      }
    }

    const page = await ctx.db
      .query("conversations")
      .withIndex("by_workspace", (q) =>
        q.eq("workspaceId", args.workspaceId).lt("_creationTime", startedAt)
      )
      .paginate({ numItems: CONVERSATION_STATS_BATCH, cursor: args.cursor });

    const deltas = new TeamDeltas();
    for (const conversation of page.page) deltas.add(conversation, 1);
    await applyTeamDeltas(ctx.db, args.workspaceId, deltas);

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.teamStatsForWorkspace, {
        workspaceId: args.workspaceId,
        startedAt,
        cursor: page.continueCursor,
      });
    }
  },
});
