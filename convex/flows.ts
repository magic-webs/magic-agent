import { ConvexError, v } from "convex/values";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import { internalMutation, mutation } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { requireArea } from "./lib/auth";
import { deleteFile, fileUrl, requireOwnKey, uploadUrlFor } from "./lib/files";
import {
  flowEdge,
  flowNode,
  flowResume,
  flowTriggers,
} from "./schema/flows";
import { kvPair } from "./schema/validators";
import {
  clip,
  DEFAULT_TRIGGERS,
  FLOW_LIMITS,
  flowIssues,
  starterGraph,
  tidyGraph,
  type FlowTriggers,
} from "./lib/flows";

async function requireFlow(
  ctx: QueryCtx | MutationCtx,
  flowId: Id<"flows">,
  level: "view" | "edit"
) {
  const flow = await ctx.db.get("flows", flowId);
  if (!flow) throw new ConvexError("Flow not found");
  await requireArea(ctx, flow.workspaceId, "build", level);
  return flow;
}

function mediaKeys(nodes: Doc<"flows">["nodes"]): string[] {
  return nodes.map((node) => node.imageKey).filter((key): key is string => Boolean(key));
}

function tidyTriggers(triggers: FlowTriggers): FlowTriggers {
  const keywords = [
    ...new Set(
      triggers.keywords.map((word) => clip(word, 40).toLowerCase()).filter(Boolean)
    ),
  ].slice(0, FLOW_LIMITS.keywords);
  const intent = triggers.intent ? clip(triggers.intent, FLOW_LIMITS.intent) : "";
  const adIds = (triggers.adIds ?? []).map((id) => id.trim()).filter(Boolean).slice(0, 20);
  return {
    keywords,
    ...(intent ? { intent } : {}),
    onGreeting: triggers.onGreeting,
    ads: triggers.ads,
    ...(adIds.length ? { adIds } : {}),
    aiCanStart: triggers.aiCanStart,
  };
}

async function refreshIndex(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  const flows = await ctx.db
    .query("flows")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(200);
  const index = flows
    .filter((flow) => flow.status === "active")
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((flow) => ({
      flowId: flow._id,
      name: flow.name,
      keywords: flow.triggers.keywords,
      ...(flow.triggers.intent ? { intent: flow.triggers.intent } : {}),
      onGreeting: flow.triggers.onGreeting,
      ads: flow.triggers.ads,
      ...(flow.triggers.adIds ? { adIds: flow.triggers.adIds } : {}),
      aiCanStart: flow.triggers.aiCanStart,
    }));
  const workspace = await ctx.db.get("workspaces", workspaceId);
  if (!workspace) return;
  if (JSON.stringify(workspace.flowIndex ?? []) === JSON.stringify(index)) return;
  await ctx.db.patch(workspaceId, { flowIndex: index.length ? index : undefined });
}

function assertLive(flow: Pick<Doc<"flows">, "_id" | "nodes" | "edges">) {
  const issues = flowIssues(flow, flow._id);
  if (issues.length) {
    throw new ConvexError(`Fix this before turning the flow on: ${issues[0].message}`);
  }
}

export const list = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "build", "view");
    const flows = await ctx.db
      .query("flows")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .order("desc")
      .take(200);
    return flows.map((flow) => ({
      _id: flow._id,
      name: flow.name,
      description: flow.description,
      status: flow.status,
      triggers: flow.triggers,
      steps: flow.nodes.filter((node) => node.type !== "start").length,
      updatedAt: flow.updatedAt,
    }));
  },
});

export const get = query({
  args: { flowId: v.id("flows") },
  handler: async (ctx, args) => {
    const flow = await requireFlow(ctx, args.flowId, "view");
    const [agents, books, flows] = await Promise.all([
      ctx.db
        .query("agents")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", flow.workspaceId))
        .take(100),
      ctx.db
        .query("recordBooks")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", flow.workspaceId))
        .take(100),
      ctx.db
        .query("flows")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", flow.workspaceId))
        .take(200),
    ]);
    return {
      flow,
      media: Object.fromEntries(mediaKeys(flow.nodes).map((key) => [key, fileUrl(key)])),
      agents: agents
        .filter((agent) => agent.kind !== "follow_up" && agent.kind !== "marketing")
        .map((agent) => ({
          _id: agent._id,
          name: agent.botName || agent.name,
          kind: agent.kind ?? "specialist",
          status: agent.status,
        })),
      books: books
        .filter((book) => book.status !== "archived")
        .map((book) => ({
          _id: book._id,
          name: book.name,
          fields: book.fields.map((field) => ({ key: field.key, label: field.label })),
        })),
      flows: flows
        .filter((other) => other._id !== flow._id)
        .map((other) => ({ _id: other._id, name: other.name, status: other.status })),
    };
  },
});

export const create = mutation({
  args: { workspaceId: v.id("workspaces"), name: v.string() },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "build", "edit");
    const name = clip(args.name, FLOW_LIMITS.name) || "Untitled flow";
    const now = Date.now();
    return await ctx.db.insert("flows", {
      workspaceId: args.workspaceId,
      name,
      status: "draft",
      triggers: DEFAULT_TRIGGERS,
      resume: { enabled: true },
      ...starterGraph(),
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const save = mutation({
  args: {
    flowId: v.id("flows"),
    name: v.string(),
    description: v.optional(v.string()),
    triggers: flowTriggers,
    resume: flowResume,
    nodes: v.array(flowNode),
    edges: v.array(flowEdge),
  },
  handler: async (ctx, args) => {
    const flow = await requireFlow(ctx, args.flowId, "edit");
    const graph = tidyGraph({ nodes: args.nodes, edges: args.edges });
    for (const key of mediaKeys(graph.nodes)) requireOwnKey(key, "flows", flow.workspaceId);
    for (const node of graph.nodes) {
      if (node.agentId) {
        const agent = await ctx.db.get("agents", node.agentId);
        if (agent?.workspaceId !== flow.workspaceId) throw new ConvexError("Unknown agent");
      }
      if (node.bookId) {
        const book = await ctx.db.get("recordBooks", node.bookId);
        if (book?.workspaceId !== flow.workspaceId) throw new ConvexError("Unknown record book");
      }
      if (node.flowId) {
        const target = await ctx.db.get("flows", node.flowId);
        if (target?.workspaceId !== flow.workspaceId) throw new ConvexError("Unknown flow");
      }
    }
    if (flow.status === "active") assertLive({ _id: flow._id, ...graph });

    const kept = new Set(mediaKeys(graph.nodes));
    for (const key of mediaKeys(flow.nodes)) {
      if (!kept.has(key)) await deleteFile(ctx, key);
    }

    const description = args.description?.trim().slice(0, 300);
    await ctx.db.patch(args.flowId, {
      name: clip(args.name, FLOW_LIMITS.name) || flow.name,
      description: description || undefined,
      triggers: tidyTriggers(args.triggers),
      resume: {
        enabled: args.resume.enabled,
        ...(args.resume.text?.trim() ? { text: args.resume.text.trim().slice(0, 300) } : {}),
        ...(args.resume.yes?.trim() ? { yes: clip(args.resume.yes, FLOW_LIMITS.title) } : {}),
        ...(args.resume.no?.trim() ? { no: clip(args.resume.no, FLOW_LIMITS.title) } : {}),
      },
      nodes: graph.nodes,
      edges: graph.edges,
      updatedAt: Date.now(),
    });
    await refreshIndex(ctx, flow.workspaceId);
    return { issues: flowIssues(graph, flow._id) };
  },
});

export const setStatus = mutation({
  args: {
    flowId: v.id("flows"),
    status: v.union(v.literal("draft"), v.literal("active"), v.literal("paused")),
  },
  handler: async (ctx, args) => {
    const flow = await requireFlow(ctx, args.flowId, "edit");
    if (args.status === "active") assertLive(flow);
    await ctx.db.patch(args.flowId, { status: args.status, updatedAt: Date.now() });
    await refreshIndex(ctx, flow.workspaceId);
  },
});

export const duplicate = mutation({
  args: { flowId: v.id("flows") },
  handler: async (ctx, args) => {
    const flow = await requireFlow(ctx, args.flowId, "edit");
    const now = Date.now();
    return await ctx.db.insert("flows", {
      workspaceId: flow.workspaceId,
      name: clip(`${flow.name} copy`, FLOW_LIMITS.name),
      ...(flow.description ? { description: flow.description } : {}),
      status: "draft",
      triggers: flow.triggers,
      resume: flow.resume,
      nodes: flow.nodes.map((node) => ({
        ...node,
        imageKey: undefined,
        mediaType: undefined,
        fileName: undefined,
      })),
      edges: flow.edges,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const remove = mutation({
  args: { flowId: v.id("flows") },
  handler: async (ctx, args) => {
    const flow = await requireFlow(ctx, args.flowId, "edit");
    const sessions = await ctx.db
      .query("flowSessions")
      .withIndex("by_flow", (q) => q.eq("flowId", args.flowId))
      .take(500);
    for (const session of sessions) await ctx.db.delete(session._id);
    for (const key of mediaKeys(flow.nodes)) await deleteFile(ctx, key);
    await ctx.db.delete(args.flowId);
    await refreshIndex(ctx, flow.workspaceId);
  },
});

export const generateUploadUrl = mutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "build", "edit");
    return await uploadUrlFor("flows", args.workspaceId);
  },
});

export const imageUrl = query({
  args: { workspaceId: v.id("workspaces"), key: v.string() },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "build", "view");
    requireOwnKey(args.key, "flows", args.workspaceId);
    return fileUrl(args.key);
  },
});

export const sessionFor = internalQuery({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("flowSessions")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .first();
  },
});

export const load = internalQuery({
  args: { flowId: v.id("flows") },
  handler: async (ctx, args) => await ctx.db.get("flows", args.flowId),
});

export const conversationTarget = internalQuery({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get("conversations", args.conversationId);
    if (!conversation) return null;
    const contact = await ctx.db.get("contacts", conversation.contactId);
    return {
      channelType: conversation.channelType,
      channelId: conversation.channelId,
      externalId: contact?.externalId,
      humanHandling: Boolean(conversation.humanHandling),
    };
  },
});

export const contactTags = internalQuery({
  args: { contactId: v.id("contacts") },
  handler: async (ctx, args) => {
    const contact = await ctx.db.get("contacts", args.contactId);
    return contact?.tags ?? [];
  },
});

export const saveSession = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    flowId: v.id("flows"),
    nodeId: v.string(),
    status: v.union(v.literal("waiting"), v.literal("paused")),
    answers: v.array(kvPair),
    path: v.array(v.string()),
    retries: v.optional(v.number()),
    restart: v.boolean(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("flowSessions")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .first();
    const fields = {
      flowId: args.flowId,
      nodeId: args.nodeId,
      status: args.status,
      answers: args.answers.slice(-30),
      path: args.path.slice(-30),
      retries: args.retries,
      offeredAt: undefined,
      updatedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, {
        ...fields,
        ...(args.restart ? { startedAt: now } : {}),
      });
      return;
    }
    await ctx.db.insert("flowSessions", {
      workspaceId: args.workspaceId,
      conversationId: args.conversationId,
      ...fields,
      startedAt: now,
    });
  },
});

export const clearSession = internalMutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("flowSessions")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .first();
    if (existing) await ctx.db.delete(existing._id);
  },
});

export const markOffered = internalMutation({
  args: { sessionId: v.id("flowSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get("flowSessions", args.sessionId);
    if (!session || session.offeredAt) return false;
    await ctx.db.patch(args.sessionId, { offeredAt: Date.now() });
    return true;
  },
});

export const tagContact = internalMutation({
  args: { contactId: v.id("contacts"), tag: v.string() },
  handler: async (ctx, args) => {
    const contact = await ctx.db.get("contacts", args.contactId);
    const tag = args.tag.trim();
    if (!contact || !tag) return;
    const tags = contact.tags ?? [];
    if (tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return;
    await ctx.db.patch(args.contactId, { tags: [...tags, tag].slice(-50) });
  },
});
