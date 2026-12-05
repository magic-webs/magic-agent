import { ConvexError, v, type Infer } from "convex/values";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation } from "./functions";
import type { MutationCtx } from "./_generated/server";
import { AuthError, getPrincipal, principalKey, requireArea, requireWorkspace } from "./lib/auth";
import { fileUrl, r2, requireOwnKey } from "./lib/files";
import { chargeGenieWish, refund } from "./lib/charge";
import { genieBlock } from "./lib/wallet";
import { settingsFor } from "./genieSettings";
import { genieActionState, genieAttachment, genieStatus } from "./schema/genie";

const THREAD_LIST = 50;
const MAX_TITLE = 80;
const ITEM_LIMIT = 300;
const MAX_ATTACHMENTS = 5;
const MAX_TEXT = 8_000;

type ModelMessage = Record<string, unknown>;

async function ownThread(ctx: QueryCtx, threadId: Id<"genieThreads">) {
  const principal = await getPrincipal(ctx);
  if (!principal) throw new AuthError("Sign in to continue.");
  const thread = await ctx.db.get("genieThreads", threadId);
  if (!thread) return null;
  await requireWorkspace(ctx, thread.workspaceId);
  if (thread.owner !== principalKey(principal)) return null;
  return thread;
}

async function requireThread(ctx: QueryCtx, threadId: Id<"genieThreads">) {
  const thread = await ownThread(ctx, threadId);
  if (!thread) throw new ConvexError("That Genie chat no longer exists.");
  return thread;
}

async function readMemory(ctx: QueryCtx, threadId: Id<"genieThreads">) {
  const row = await ctx.db
    .query("genieMemory")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .unique();
  return { row, messages: row ? (JSON.parse(row.messages) as ModelMessage[]) : [] };
}

async function writeMemory(
  ctx: MutationCtx,
  threadId: Id<"genieThreads">,
  row: Doc<"genieMemory"> | null,
  messages: ModelMessage[]
) {
  const text = JSON.stringify(messages);
  if (row) await ctx.db.patch("genieMemory", row._id, { messages: text });
  else await ctx.db.insert("genieMemory", { threadId, messages: text });
}

async function pendingActions(ctx: QueryCtx, threadId: Id<"genieThreads">) {
  const items = await ctx.db
    .query("genieItems")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .order("desc")
    .take(60);
  return items.filter((item) => item.approvalId !== undefined);
}

/** Answers every decided approval in one tool message, which is what the model expects back. */
async function answerApprovals(
  ctx: MutationCtx,
  items: Doc<"genieItems">[],
  messages: ModelMessage[],
  reason?: string
) {
  const content = [];
  for (const item of items) {
    if (!item.approvalId) continue;
    const approved = item.state === "approved";
    content.push({
      type: "tool-approval-response",
      approvalId: item.approvalId,
      approved,
      ...(!approved && reason ? { reason } : {}),
    });
    await ctx.db.patch("genieItems", item._id, {
      approvalId: undefined,
      ...(approved ? {} : { state: "declined" as const }),
    });
  }
  if (content.length > 0) messages.push({ role: "tool", content });
}

async function startRun(
  ctx: MutationCtx,
  thread: Doc<"genieThreads">,
  patch: Partial<Doc<"genieThreads">> = {},
  speak = false
) {
  const run = thread.run + 1;
  await ctx.db.patch("genieThreads", thread._id, {
    ...patch,
    ...(speak ? { voice: true, voiceRun: run } : {}),
    status: "working",
    run,
    error: undefined,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.genieRun.run, {
    threadId: thread._id,
    run,
  });
  return run;
}

export const threads = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "genie");
    const rows = await ctx.db
      .query("genieThreads")
      .withIndex("by_owner", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("owner", principalKey(principal))
      )
      .order("desc")
      .take(THREAD_LIST);
    return rows
      .map((row) => ({
        _id: row._id,
        title: row.title,
        status: row.status,
        pinned: row.pinned ?? false,
        updatedAt: row.updatedAt,
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  },
});

export const thread = query({
  args: { threadId: v.id("genieThreads") },
  handler: async (ctx, args) => {
    const thread = await ownThread(ctx, args.threadId);
    if (!thread) return null;
    const items = await ctx.db
      .query("genieItems")
      .withIndex("by_thread", (q) => q.eq("threadId", thread._id))
      .order("desc")
      .take(ITEM_LIMIT);
    return {
      _id: thread._id,
      title: thread.title,
      status: thread.status,
      autoApprove: thread.autoApprove,
      error: thread.error ?? null,
      items: items.reverse().map((item) => ({
        _id: item._id,
        kind: item.kind,
        text: item.text,
        attachments: item.attachments ?? [],
        tool: item.tool ?? null,
        input: item.input ?? null,
        output: item.output ?? null,
        state: item.state ?? null,
        readOnly: item.readOnly ?? false,
        createdAt: item.createdAt,
      })),
    };
  },
});

type SendArgs = {
  workspaceId: Id<"workspaces">;
  threadId?: Id<"genieThreads">;
  text: string;
  attachments?: Infer<typeof genieAttachment>[];
  autoApprove?: boolean;
  voice?: boolean;
};

async function sendText(ctx: MutationCtx, args: SendArgs, speak = false) {
  const principal = await requireArea(ctx, args.workspaceId, "genie", "edit");
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new AuthError("Sign in to continue.");

  const text = args.text.trim().slice(0, MAX_TEXT);
  const attachments = (args.attachments ?? []).slice(0, MAX_ATTACHMENTS);
  if (!text && attachments.length === 0) {
    throw new ConvexError("Ask Genie something first.");
  }
  for (const file of attachments) {
    requireOwnKey(file.key, "knowledge", args.workspaceId);
  }
  const blocked = await genieBlock(ctx, args.workspaceId);
  if (blocked) throw new ConvexError(blocked);

  let thread: Doc<"genieThreads">;
  if (args.threadId) {
    thread = await requireThread(ctx, args.threadId);
    if (thread.workspaceId !== args.workspaceId) {
      throw new ConvexError("That Genie chat belongs to another workspace.");
    }
    if (thread.status === "working") {
      throw new ConvexError("Genie is still working on your last request.");
    }
  } else {
    const now = Date.now();
    const title = (text || attachments[0]?.name || "New chat").replace(/\s+/g, " ");
    const id = await ctx.db.insert("genieThreads", {
      workspaceId: args.workspaceId,
      owner: principalKey(principal),
      subject: identity.subject,
      title: title.length > 60 ? `${title.slice(0, 59)}…` : title,
      status: "idle",
      autoApprove: args.autoApprove ?? false,
      run: 0,
      updatedAt: now,
    });
    thread = (await ctx.db.get("genieThreads", id))!;
  }

  const memory = await readMemory(ctx, thread._id);
  if (thread.status === "waiting") {
    const waiting = await pendingActions(ctx, thread._id);
    for (const item of waiting) {
      if (item.state === "pending") {
        await ctx.db.patch("genieItems", item._id, { state: "declined" });
        item.state = "declined";
      }
    }
    await answerApprovals(
      ctx,
      waiting,
      memory.messages,
      "The user moved on without approving this."
    );
  }

  const files = attachments.map(
    (file) => `- ${file.name} (${file.mime}) — fileKey: ${file.key}`
  );
  const body = files.length
    ? `${text}\n\nAttached files, already uploaded to the knowledge folder:\n${files.join("\n")}`
    : text;
  const images = attachments.filter((file) => file.mime.startsWith("image/"));
  memory.messages.push({
    role: "user",
    content: images.length
      ? [
          { type: "text", text: body },
          ...images.map((file) => ({
            type: "image",
            image: fileUrl(file.key),
            mediaType: file.mime,
          })),
        ]
      : body,
  });
  await writeMemory(ctx, thread._id, memory.row, memory.messages);

  await ctx.db.insert("genieItems", {
    threadId: thread._id,
    kind: "user",
    text,
    ...(attachments.length ? { attachments } : {}),
    createdAt: Date.now(),
  });

  const wishEventId = await chargeGenieWish(ctx, {
    workspaceId: args.workspaceId,
    preview: text || attachments[0]?.name,
  });
  const run = await startRun(
    ctx,
    thread,
    { subject: identity.subject, wishEventId, voice: args.voice ? true : undefined },
    speak
  );
  return { threadId: thread._id, run };
}

export const send = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    threadId: v.optional(v.id("genieThreads")),
    text: v.string(),
    attachments: v.optional(v.array(genieAttachment)),
    autoApprove: v.optional(v.boolean()),
    voice: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => (await sendText(ctx, args)).threadId,
});

export const decide = mutation({
  args: {
    threadId: v.id("genieThreads"),
    itemId: v.optional(v.id("genieItems")),
    approve: v.boolean(),
  },
  handler: async (ctx, args) => {
    await decideAll(ctx, args);
    return null;
  },
});

const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|approve|confirm|haan|han|ha)\b/i;
const NO = /^(no|nope|don't|do not|cancel|skip|decline|nahi|nah)\b/i;

export const voiceTurn = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    threadId: v.optional(v.id("genieThreads")),
    text: v.optional(v.string()),
    approve: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ threadId: Id<"genieThreads">; run: number | null }> => {
    let approve = args.approve;
    const text = args.text?.trim() ?? "";
    if (args.threadId && approve === undefined) {
      const thread = await requireThread(ctx, args.threadId);
      if (thread.status === "waiting" && (YES.test(text) || NO.test(text))) approve = YES.test(text);
    }
    if (approve !== undefined) {
      if (!args.threadId) throw new ConvexError("There is nothing waiting for an answer.");
      const run = await decideAll(ctx, { threadId: args.threadId, approve }, true);
      return { threadId: args.threadId, run };
    }
    return await sendText(ctx, { workspaceId: args.workspaceId, threadId: args.threadId, text, voice: true }, true);
  },
});

async function decideAll(
  ctx: MutationCtx,
  args: { threadId: Id<"genieThreads">; itemId?: Id<"genieItems">; approve: boolean },
  speak = false
): Promise<number | null> {
  const thread = await requireThread(ctx, args.threadId);
  if (thread.status !== "waiting") return null;

  const waiting = await pendingActions(ctx, thread._id);
  for (const item of waiting) {
    if (item.state !== "pending") continue;
    if (args.itemId && item._id !== args.itemId) continue;
    const state = args.approve ? ("approved" as const) : ("declined" as const);
    await ctx.db.patch("genieItems", item._id, { state });
    item.state = state;
  }
  if (waiting.some((item) => item.state === "pending")) return null;

  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new AuthError("Sign in to continue.");
  const memory = await readMemory(ctx, thread._id);
  await answerApprovals(ctx, waiting, memory.messages, "The user declined this.");
  await writeMemory(ctx, thread._id, memory.row, memory.messages);
  return await startRun(ctx, thread, { subject: identity.subject }, speak);
}

export const stop = mutation({
  args: { threadId: v.id("genieThreads") },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args.threadId);
    if (thread.status !== "working" && thread.status !== "waiting") return null;

    const memory = await readMemory(ctx, thread._id);
    const waiting = await pendingActions(ctx, thread._id);
    for (const item of waiting) {
      if (item.state === "pending") item.state = "declined";
    }
    await answerApprovals(ctx, waiting, memory.messages, "The user stopped Genie.");
    await writeMemory(ctx, thread._id, memory.row, memory.messages);

    await ctx.db.patch("genieThreads", thread._id, {
      status: "idle",
      run: thread.run + 1,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const setAutoApprove = mutation({
  args: { threadId: v.id("genieThreads"), autoApprove: v.boolean() },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args.threadId);
    await ctx.db.patch("genieThreads", thread._id, { autoApprove: args.autoApprove });
    return null;
  },
});

export const rename = mutation({
  args: { threadId: v.id("genieThreads"), title: v.string() },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args.threadId);
    const title = args.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    if (!title) throw new ConvexError("Give the chat a name.");
    await ctx.db.patch("genieThreads", thread._id, { title });
    return null;
  },
});

export const setPinned = mutation({
  args: { threadId: v.id("genieThreads"), pinned: v.boolean() },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args.threadId);
    await ctx.db.patch("genieThreads", thread._id, { pinned: args.pinned });
    return null;
  },
});

export const remove = mutation({
  args: { threadId: v.id("genieThreads") },
  handler: async (ctx, args) => {
    const thread = await requireThread(ctx, args.threadId);
    const items = await ctx.db
      .query("genieItems")
      .withIndex("by_thread", (q) => q.eq("threadId", thread._id))
      .collect();
    for (const item of items) await ctx.db.delete("genieItems", item._id);
    await dropClipsBefore(ctx, thread._id, Infinity);
    const memory = await readMemory(ctx, thread._id);
    if (memory.row) await ctx.db.delete("genieMemory", memory.row._id);
    await ctx.db.delete("genieThreads", thread._id);
    return null;
  },
});

export const context = internalQuery({
  args: { threadId: v.id("genieThreads") },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("genieThreads", args.threadId);
    if (!thread) return null;
    const workspace = await ctx.db.get("workspaces", thread.workspaceId);
    if (!workspace) return null;
    const memory = await readMemory(ctx, thread._id);
    return {
      run: thread.run,
      subject: thread.subject,
      autoApprove: thread.autoApprove,
      voice: thread.voice ?? false,
      speak: thread.voiceRun === thread.run,
      messages: memory.row?.messages ?? "[]",
      settings: await settingsFor(ctx, thread.owner),
      workspace: {
        _id: workspace._id,
        slug: workspace.slug,
        name: workspace.name,
        ownerName: workspace.ownerName ?? null,
        timezone: workspace.timezone,
        currency: workspace.currency,
      },
    };
  },
});

const actionRow = v.object({
  toolCallId: v.string(),
  tool: v.string(),
  title: v.optional(v.string()),
  input: v.optional(v.string()),
  output: v.optional(v.string()),
  readOnly: v.optional(v.boolean()),
  state: v.optional(genieActionState),
  approvalId: v.optional(v.string()),
});

export const recordActions = internalMutation({
  args: {
    threadId: v.id("genieThreads"),
    run: v.number(),
    actions: v.array(actionRow),
  },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("genieThreads", args.threadId);
    if (!thread || thread.run !== args.run) return null;

    for (const action of args.actions) {
      const existing = await ctx.db
        .query("genieItems")
        .withIndex("by_tool_call", (q) =>
          q.eq("threadId", thread._id).eq("toolCallId", action.toolCallId)
        )
        .first();
      const fields = {
        ...(action.input !== undefined ? { input: action.input } : {}),
        ...(action.output !== undefined ? { output: action.output } : {}),
        ...(action.state !== undefined ? { state: action.state } : {}),
        ...(action.approvalId !== undefined ? { approvalId: action.approvalId } : {}),
        ...(action.readOnly !== undefined ? { readOnly: action.readOnly } : {}),
      };
      if (existing) {
        // A declined call stays declined whatever the model reports back.
        if (existing.state === "declined") continue;
        await ctx.db.patch("genieItems", existing._id, fields);
      } else {
        await ctx.db.insert("genieItems", {
          threadId: thread._id,
          kind: "action",
          text: action.title ?? action.tool,
          tool: action.tool,
          toolCallId: action.toolCallId,
          ...fields,
          createdAt: Date.now(),
        });
      }
    }
    return null;
  },
});

export const replyForSpeech = internalQuery({
  args: { itemId: v.id("genieItems") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get("genieItems", args.itemId);
    if (!item || item.kind === "user") throw new ConvexError("Only Genie's replies can be played.");
    const thread = await ownThread(ctx, item.threadId);
    if (!thread) throw new ConvexError("That Genie chat no longer exists.");
    return { workspaceId: thread.workspaceId, kind: item.kind, text: item.text };
  },
});

export const finish = internalMutation({
  args: {
    threadId: v.id("genieThreads"),
    run: v.number(),
    messages: v.optional(v.string()),
    reply: v.optional(v.string()),
    status: genieStatus,
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("genieThreads", args.threadId);
    if (!thread || thread.run !== args.run) return null;

    if (args.messages !== undefined) {
      const memory = await readMemory(ctx, thread._id);
      await writeMemory(ctx, thread._id, memory.row, JSON.parse(args.messages));
    }
    const recent = await ctx.db
      .query("genieItems")
      .withIndex("by_thread", (q) => q.eq("threadId", thread._id))
      .order("desc")
      .take(60);
    for (const item of recent) {
      if (item.state === "approved") {
        await ctx.db.patch("genieItems", item._id, { state: "failed" });
      }
    }
    if (args.reply) {
      await ctx.db.insert("genieItems", {
        threadId: thread._id,
        kind: "reply",
        text: args.reply,
        createdAt: Date.now(),
      });
    }
    if (args.status === "failed" && thread.wishEventId) {
      const wish = await ctx.db.get("billingEvents", thread.wishEventId);
      if (wish) await refund(ctx, wish);
    }
    await ctx.db.patch("genieThreads", thread._id, {
      status: args.status,
      error: args.error,
      wishEventId: args.status === "failed" ? undefined : thread.wishEventId,
      updatedAt: Date.now(),
    });
    return null;
  },
});

async function dropClipsBefore(ctx: MutationCtx, threadId: Id<"genieThreads">, before: number) {
  const clips = await ctx.db
    .query("genieClips")
    .withIndex("by_run", (q) => q.eq("threadId", threadId).lt("run", before))
    .collect();
  for (const clip of clips) {
    if (clip.audioKey) await r2.deleteObject(ctx, clip.audioKey).catch(() => undefined);
    await ctx.db.delete("genieClips", clip._id);
  }
}

export const dropClips = internalMutation({
  args: { threadId: v.id("genieThreads"), before: v.number() },
  handler: async (ctx, args) => {
    await dropClipsBefore(ctx, args.threadId, args.before);
    return null;
  },
});

export const addClip = internalMutation({
  args: {
    threadId: v.id("genieThreads"),
    run: v.number(),
    index: v.number(),
    text: v.string(),
    audioKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("genieThreads", args.threadId);
    if (!thread || thread.run !== args.run) {
      if (args.audioKey) await r2.deleteObject(ctx, args.audioKey).catch(() => undefined);
      return null;
    }
    await ctx.db.insert("genieClips", { ...args, createdAt: Date.now() });
    return null;
  },
});

export const voiceClips = query({
  args: { threadId: v.id("genieThreads"), run: v.number() },
  handler: async (ctx, args) => {
    const thread = await ownThread(ctx, args.threadId);
    if (!thread) return null;
    const clips = await ctx.db
      .query("genieClips")
      .withIndex("by_run", (q) => q.eq("threadId", thread._id).eq("run", args.run))
      .collect();
    const last = await ctx.db
      .query("genieItems")
      .withIndex("by_thread", (q) => q.eq("threadId", thread._id))
      .order("desc")
      .first();
    const busy = thread.run === args.run && thread.status === "working";
    return {
      run: thread.run,
      status: thread.status,
      error: thread.error ?? null,
      step: busy && last?.kind === "action" ? last.text : null,
      clips: clips.map((clip) => ({
        index: clip.index,
        text: clip.text,
        url: clip.audioKey ? fileUrl(clip.audioKey) : null,
      })),
    };
  },
});
