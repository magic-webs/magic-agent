import { v } from "convex/values";
import { query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireArea } from "./lib/auth";

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_CAP = 2500;
const EVENT_CAP = 1000;

export const performance = query({
  args: {
    workspaceId: v.id("workspaces"),
    days: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "team");
    const days = Math.max(1, Math.min(Math.floor(args.days), 90));
    const start = args.now - days * DAY_MS;

    const [active, closed, escalated, members, agents] = await Promise.all([
      ctx.db
        .query("conversations")
        .withIndex("by_workspace_lastMessageAt", (q) =>
          q.eq("workspaceId", args.workspaceId).gte("lastMessageAt", start)
        )
        .order("desc")
        .take(ACTIVE_CAP),
      ctx.db
        .query("conversations")
        .withIndex("by_workspace_and_closedAt", (q) =>
          q.eq("workspaceId", args.workspaceId).gte("closedAt", start)
        )
        .order("desc")
        .take(EVENT_CAP),
      ctx.db
        .query("conversations")
        .withIndex("by_workspace_and_escalatedAt", (q) =>
          q.eq("workspaceId", args.workspaceId).gte("escalatedAt", start)
        )
        .order("desc")
        .take(EVENT_CAP),
      ctx.db
        .query("teamMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
        .collect(),
      ctx.db
        .query("agents")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
        .collect(),
    ]);

    const rows = new Map<Id<"conversations">, Doc<"conversations">>();
    for (const row of [...active, ...closed, ...escalated]) {
      if (!row.marketingOnly) rows.set(row._id, row);
    }
    const all = [...rows.values()];
    const inWindow = (at: number | undefined) => at !== undefined && at >= start;

    const talked = all.filter((row) => row.lastMessageAt >= start);
    const byTeam = talked.filter((row) => (row.repliedMemberIds?.length ?? 0) > 0);
    const waiting = talked.filter(
      (row) => row.status === "escalated" && (row.repliedMemberIds?.length ?? 0) === 0
    );
    const byAi = talked.filter(
      (row) => (row.repliedMemberIds?.length ?? 0) === 0 && row.status !== "escalated"
    );

    const aiCounts = new Map<Id<"agents">, number>();
    for (const row of byAi) {
      const agentId = row.activeAgentId ?? row.agentId;
      aiCounts.set(agentId, (aiCounts.get(agentId) ?? 0) + 1);
    }
    const aiAgents = agents
      .map((agent) => ({
        agentId: agent._id,
        name: agent.botName,
        solved: aiCounts.get(agent._id) ?? 0,
      }))
      .filter((agent) => agent.solved > 0)
      .sort((a, b) => b.solved - a.solved);

    const humans = [...members]
      .sort(
        (a, b) =>
          Number(Boolean(b.isOwner)) - Number(Boolean(a.isOwner)) ||
          a.createdAt - b.createdAt
      )
      .map((member) => {
        const assigned = all.filter(
          (row) => row.assignedMemberId === member._id && inWindow(row.assignedAt)
        );
        const resolved = all.filter(
          (row) =>
            row.status === "closed" &&
            row.closedByMemberId === member._id &&
            inWindow(row.closedAt)
        ).length;
        const responses = assigned
          .filter(
            (row) =>
              row.firstTeamReplyAt !== undefined &&
              row.assignedAt !== undefined &&
              row.firstTeamReplyAt >= row.assignedAt
          )
          .map((row) => row.firstTeamReplyAt! - row.assignedAt!);
        const closedOfAssigned = assigned.filter((row) => row.status === "closed").length;
        return {
          memberId: member._id,
          name: member.name,
          isOwner: Boolean(member.isOwner),
          status: member.status,
          assigned: assigned.length,
          open: assigned.length - closedOfAssigned,
          resolved,
          avgFirstResponseMs: responses.length
            ? Math.round(responses.reduce((sum, ms) => sum + ms, 0) / responses.length)
            : null,
          closeRate: assigned.length
            ? Math.round((closedOfAssigned / assigned.length) * 100)
            : null,
        };
      });

    const escalations = all.filter((row) => inWindow(row.escalatedAt));
    const escalationBreakdown = {
      total: escalations.length,
      unassigned: escalations.filter(
        (row) => row.status === "escalated" && !row.assignedMemberId
      ).length,
      assigned: escalations.filter(
        (row) => row.status === "escalated" && row.assignedMemberId
      ).length,
      resolved: escalations.filter((row) => row.status === "closed").length,
      returnedToAi: escalations.filter((row) => row.status === "open").length,
    };

    return {
      windowDays: days,
      capped:
        active.length === ACTIVE_CAP ||
        closed.length === EVENT_CAP ||
        escalated.length === EVENT_CAP,
      totals: {
        conversations: talked.length,
        solvedByAi: byAi.length,
        solvedByTeam: byTeam.length,
        waiting: waiting.length,
      },
      aiAgents,
      humans,
      escalations: escalationBreakdown,
    };
  },
});
