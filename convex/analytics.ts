import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireArea } from "./lib/auth";
import { dayKey } from "./lib/dailyStats";
import { channelsFrom, type Channel } from "./lib/conversationStats";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Everything the workspace dashboard plots, in one read.
 *
 * `now` is an argument rather than a `Date.now()` call: Convex queries are not
 * re-run just because time passed, so a wall-clock read inside one would go
 * stale and would also poison the query cache. The client passes a value
 * rounded to the hour, which keeps the cache key stable.
 */
export const dashboard = query({
  args: {
    workspaceId: v.id("workspaces"),
    days: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "dashboard");

    const days = Math.max(1, Math.min(Math.floor(args.days), 90));
    // Bucket boundaries are UTC midnights; `now` decides which day is "today".
    const todayStart = Date.UTC(
      new Date(args.now).getUTCFullYear(),
      new Date(args.now).getUTCMonth(),
      new Date(args.now).getUTCDate()
    );
    const windowStart = todayStart - (days - 1) * DAY_MS;
    const previousStart = windowStart - days * DAY_MS;

    const [totals, dailyRows] = await Promise.all([
      ctx.db
        .query("conversationTotals")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
        .unique(),
      ctx.db
        .query("dailyStats")
        .withIndex("by_workspace_day", (q) =>
          q.eq("workspaceId", args.workspaceId).gte("day", dayKey(previousStart))
        )
        .collect(),
    ]);

    // --- daily series -----------------------------------------------------
    const buckets = new Map<
      string,
      {
        date: string;
        conversations: number;
        messages: number;
        /** Mean assistant reply time that day, in seconds. Null on quiet days. */
        replySeconds: number | null;
        channels: Record<Channel, number>;
        escalated: number;
      }
    >();
    for (let i = 0; i < days; i++) {
      const key = dayKey(windowStart + i * DAY_MS);
      buckets.set(key, {
        date: key,
        conversations: 0,
        messages: 0,
        replySeconds: null,
        channels: channelsFrom(undefined),
        escalated: 0,
      });
    }
    for (const row of dailyRows) {
      const bucket = buckets.get(row.day);
      if (!bucket) continue;
      bucket.conversations = row.conversations ?? 0;
      bucket.escalated = row.escalated ?? 0;
      bucket.channels = channelsFrom(row.channels);
      bucket.messages = row.messages;
      if (row.latencyCount > 0) {
        bucket.replySeconds =
          Math.round((row.latencyTotalMs / row.latencyCount / 1000) * 10) / 10;
      }
    }

    // --- window vs the window before it, for the stat deltas --------------
    const windowDay = dayKey(windowStart);
    const sumDays = (inRange: (day: string) => boolean) => {
      const rows = dailyRows.filter((row) => inRange(row.day));
      const sum = (pick: (row: (typeof rows)[number]) => number) =>
        rows.reduce((total, row) => total + pick(row), 0);
      const latencyCount = sum((row) => row.latencyCount);
      return {
        conversations: sum((row) => row.conversations ?? 0),
        messages: sum((row) => row.messages),
        escalated: sum((row) => row.escalated ?? 0),
        avgLatencyMs: latencyCount
          ? Math.round(sum((row) => row.latencyTotalMs) / latencyCount)
          : null,
      };
    };
    const current = sumDays((day) => day >= windowDay);
    const before = sumDays((day) => day < windowDay);

    return {
      windowDays: days,
      daily: [...buckets.values()],
      totals: current,
      previous: before,
      channels: channelsFrom(totals?.channels),
    };
  },
});
