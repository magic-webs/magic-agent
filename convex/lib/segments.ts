import type { Doc } from "../_generated/dataModel";

const DAY_MS = 24 * 60 * 60 * 1000;

type Activity = Pick<Doc<"contacts">, "_id" | "lastReadAt" | "lastRepliedAt" | "lastOrderAt" | "lastInboundAt">;

export type ThreadSets = {
  include: Set<string>;
  exclude: Set<string>;
  segments: Record<string, Set<string>>;
};

export const THREAD_SEGMENT_KEYS = ["awaiting_reply", "escalated_open", "team_handling", "nudged_no_reply"];

const inThread = (key: string) => (contact: Activity, _now: number, threads?: ThreadSets) =>
  threads?.segments[key]?.has(contact._id) ?? false;

export const SEGMENTS: Array<{
  key: string;
  label: string;
  test: (contact: Activity, now: number, threads?: ThreadSets) => boolean;
}> = [
  {
    key: "read_no_reply",
    label: "Read but didn't reply (30 days)",
    test: (contact, now) =>
      (contact.lastReadAt ?? 0) >= now - 30 * DAY_MS &&
      (contact.lastRepliedAt ?? 0) < now - 30 * DAY_MS,
  },
  {
    key: "ordered_recently",
    label: "Ordered in the last 30 days",
    test: (contact, now) => (contact.lastOrderAt ?? 0) >= now - 30 * DAY_MS,
  },
  {
    key: "lapsed",
    label: "Ordered before, not in 90 days",
    test: (contact, now) =>
      contact.lastOrderAt !== undefined && contact.lastOrderAt < now - 90 * DAY_MS,
  },
  {
    key: "silent",
    label: "Silent for 90 days",
    test: (contact, now) => (contact.lastInboundAt ?? 0) < now - 90 * DAY_MS,
  },
  {
    key: "never_read",
    label: "Never read a marketing message",
    test: (contact) => contact.lastReadAt === undefined,
  },
  {
    key: "window_open",
    label: "Reply window open (wrote in 24 hours)",
    test: (contact, now) => (contact.lastInboundAt ?? 0) >= now - DAY_MS,
  },
  {
    key: "window_expired",
    label: "Reply window expired",
    test: (contact, now) =>
      contact.lastInboundAt !== undefined && contact.lastInboundAt < now - DAY_MS,
  },
  {
    key: "wrote_7d",
    label: "Wrote in the last 7 days",
    test: (contact, now) => (contact.lastInboundAt ?? 0) >= now - 7 * DAY_MS,
  },
  {
    key: "wrote_30d",
    label: "Wrote in the last 30 days",
    test: (contact, now) => (contact.lastInboundAt ?? 0) >= now - 30 * DAY_MS,
  },
  {
    key: "never_wrote",
    label: "Never wrote to us",
    test: (contact) => contact.lastInboundAt === undefined,
  },
  { key: "awaiting_reply", label: "Waiting for our reply", test: inThread("awaiting_reply") },
  { key: "escalated_open", label: "Escalated, not resolved", test: inThread("escalated_open") },
  { key: "team_handling", label: "Taken over by the team", test: inThread("team_handling") },
  { key: "nudged_no_reply", label: "Nudged, no reply since", test: inThread("nudged_no_reply") },
];

export function inSegments(
  contact: Activity,
  segments: string[] | undefined,
  now: number,
  threads?: ThreadSets
) {
  return (segments ?? []).every(
    (key) => SEGMENTS.find((segment) => segment.key === key)?.test(contact, now, threads) ?? true
  );
}
