import { v } from "convex/values";
import { query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireArea } from "./lib/auth";
import { dayKey } from "./lib/dailyStats";

const DAY_MS = 24 * 60 * 60 * 1000;

export const performance = query({
  args: {
    workspaceId: v.id("workspaces"),
    days: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "team");
    const days = Math.max(1, Math.min(Math.floor(args.days), 90));
    const firstDay = dayKey(args.now - (days - 1) * DAY_MS);

    const [rows, members, agents, assignees] = await Promise.all([
      ctx.db
        .query("teamDailyStats")
        .withIndex("by_workspace_and_day", (q) =>
          q.eq("workspaceId", args.workspaceId).gte("day", firstDay)
        )
        .collect(),
      ctx.db
        .query("teamMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
        .collect(),
      ctx.db
        .query("agents")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
        .collect(),
      ctx.db
        .query("inboxAssigneeCounts")
        .withIndex("by_workspace_member", (q) => q.eq("workspaceId", args.workspaceId))
        .collect(),
    ]);

    const workspace = {
      started: 0,
      teamReplied: 0,
      waiting: 0,
      escalated: 0,
      escalationUnassigned: 0,
      escalationAssigned: 0,
      escalationResolved: 0,
      escalationReturned: 0,
    };
    const aiSolved = new Map<string, number>();
    const byMember = new Map<
      Id<"teamMembers">,
      { assigned: number; assignedClosed: number; resolved: number; responseMsTotal: number; responseCount: number }
    >();

    for (const row of rows) {
      if (row.memberId) {
        const member = byMember.get(row.memberId) ?? {
          assigned: 0,
          assignedClosed: 0,
          resolved: 0,
          responseMsTotal: 0,
          responseCount: 0,
        };
        member.assigned += row.assigned ?? 0;
        member.assignedClosed += row.assignedClosed ?? 0;
        member.resolved += row.resolved ?? 0;
        member.responseMsTotal += row.responseMsTotal ?? 0;
        member.responseCount += row.responseCount ?? 0;
        byMember.set(row.memberId, member);
        continue;
      }
      for (const key of Object.keys(workspace) as (keyof typeof workspace)[]) {
        workspace[key] += row[key] ?? 0;
      }
      for (const [agentId, count] of Object.entries(row.aiSolved ?? {})) {
        aiSolved.set(agentId, (aiSolved.get(agentId) ?? 0) + count);
      }
    }

    const openNow = new Map(
      assignees.map((row) => [row.memberId ?? null, row.open + row.escalated])
    );
    const unassignedNow =
      assignees.find((row) => row.memberId === undefined)?.escalated ?? 0;

    const humans = [...members]
      .sort(
        (a, b) =>
          Number(Boolean(b.isOwner)) - Number(Boolean(a.isOwner)) ||
          a.createdAt - b.createdAt
      )
      .map((member) => {
        const stats = byMember.get(member._id);
        const assigned = stats?.assigned ?? 0;
        return {
          memberId: member._id,
          name: member.name,
          isOwner: Boolean(member.isOwner),
          status: member.status,
          assigned,
          open: openNow.get(member._id) ?? 0,
          resolved: stats?.resolved ?? 0,
          avgFirstResponseMs: stats?.responseCount
            ? Math.round(stats.responseMsTotal / stats.responseCount)
            : null,
          closeRate: assigned
            ? Math.round(((stats?.assignedClosed ?? 0) / assigned) * 100)
            : null,
        };
      });

    const aiAgents = agents
      .map((agent) => ({
        agentId: agent._id,
        name: agent.botName,
        solved: aiSolved.get(agent._id) ?? 0,
      }))
      .filter((agent) => agent.solved > 0)
      .sort((a, b) => b.solved - a.solved);

    const solvedByAi = Math.max(
      0,
      workspace.started - workspace.teamReplied - workspace.waiting
    );

    return {
      windowDays: days,
      totals: {
        conversations: workspace.started,
        solvedByAi,
        solvedByTeam: workspace.teamReplied,
        waiting: workspace.waiting,
      },
      aiAgents,
      humans,
      unassignedNow,
      escalations: {
        total: workspace.escalated,
        unassigned: workspace.escalationUnassigned,
        assigned: workspace.escalationAssigned,
        resolved: workspace.escalationResolved,
        returnedToAi: workspace.escalationReturned,
      },
    };
  },
});
