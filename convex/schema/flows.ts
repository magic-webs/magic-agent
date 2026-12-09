import { defineTable } from "convex/server";
import { v } from "convex/values";
import { escalationDepartment, kvPair } from "./validators";

export const flowNodeType = v.union(
  v.literal("start"),
  v.literal("message"),
  v.literal("ask"),
  v.literal("condition"),
  v.literal("action"),
  v.literal("ai"),
  v.literal("human"),
  v.literal("flow"),
  v.literal("end")
);

export const flowMediaType = v.union(
  v.literal("image"),
  v.literal("video"),
  v.literal("audio"),
  v.literal("document"),
  v.literal("sticker")
);

export const flowOption = v.object({
  id: v.string(),
  title: v.string(),
  description: v.optional(v.string()),
});

export const flowCondition = v.object({
  kind: v.union(
    v.literal("field"),
    v.literal("tag"),
    v.literal("hours"),
    v.literal("channel")
  ),
  field: v.optional(v.string()),
  op: v.optional(
    v.union(
      v.literal("is_set"),
      v.literal("not_set"),
      v.literal("equals"),
      v.literal("contains")
    )
  ),
  value: v.optional(v.string()),
  days: v.optional(v.array(v.number())),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
});

export const flowNode = v.object({
  id: v.string(),
  type: flowNodeType,
  x: v.number(),
  y: v.number(),
  label: v.optional(v.string()),
  text: v.optional(v.string()),
  imageKey: v.optional(v.string()),
  mediaType: v.optional(flowMediaType),
  fileName: v.optional(v.string()),
  header: v.optional(v.string()),
  footer: v.optional(v.string()),
  options: v.optional(v.array(flowOption)),
  listButton: v.optional(v.string()),
  linkUrl: v.optional(v.string()),
  linkText: v.optional(v.string()),
  field: v.optional(v.string()),
  validate: v.optional(
    v.union(
      v.literal("text"),
      v.literal("number"),
      v.literal("email"),
      v.literal("phone"),
      v.literal("date")
    )
  ),
  condition: v.optional(flowCondition),
  action: v.optional(
    v.union(v.literal("tag"), v.literal("field"), v.literal("record"))
  ),
  tag: v.optional(v.string()),
  value: v.optional(v.string()),
  bookId: v.optional(v.id("recordBooks")),
  values: v.optional(v.array(kvPair)),
  agentId: v.optional(v.id("agents")),
  note: v.optional(v.string()),
  department: v.optional(escalationDepartment),
  flowId: v.optional(v.id("flows")),
});

export const flowEdge = v.object({
  id: v.string(),
  source: v.string(),
  handle: v.optional(v.string()),
  target: v.string(),
});

export const flowTriggers = v.object({
  keywords: v.array(v.string()),
  intent: v.optional(v.string()),
  onGreeting: v.boolean(),
  ads: v.union(v.literal("none"), v.literal("any"), v.literal("listed")),
  adIds: v.optional(v.array(v.string())),
  aiCanStart: v.boolean(),
});

export const flowResume = v.object({
  enabled: v.boolean(),
  text: v.optional(v.string()),
  yes: v.optional(v.string()),
  no: v.optional(v.string()),
});

export const flowIndexEntry = v.object({
  flowId: v.id("flows"),
  name: v.string(),
  keywords: v.array(v.string()),
  intent: v.optional(v.string()),
  onGreeting: v.boolean(),
  ads: v.union(v.literal("none"), v.literal("any"), v.literal("listed")),
  adIds: v.optional(v.array(v.string())),
  aiCanStart: v.boolean(),
});

export const flowsTables = {
  flows: defineTable({
    workspaceId: v.id("workspaces"),
    name: v.string(),
    description: v.optional(v.string()),
    status: v.union(v.literal("draft"), v.literal("active"), v.literal("paused")),
    triggers: flowTriggers,
    resume: flowResume,
    nodes: v.array(flowNode),
    edges: v.array(flowEdge),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_workspace", ["workspaceId"]),

  flowSessions: defineTable({
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    flowId: v.id("flows"),
    nodeId: v.string(),
    status: v.union(v.literal("waiting"), v.literal("paused")),
    answers: v.array(kvPair),
    path: v.array(v.string()),
    retries: v.optional(v.number()),
    offeredAt: v.optional(v.number()),
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_flow", ["flowId"]),
};
