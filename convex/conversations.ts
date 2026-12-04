import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, type IndexRange } from "convex/server";
import type { ObjectType } from "convex/values";
import { filter as filterRows } from "convex-helpers/server/filter";
import {
  query,
  action,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { mutation, internalMutation } from "./functions";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { adReferral, channelType, escalationDepartment, kvPair } from "./schema";
import { deleteMessage, linkWamids, noteSent } from "./lib/delivery";
import { fileUrl } from "./lib/files";
import { historyText, type Outbound } from "./lib/whatsappSend";
import { normaliseBirthday } from "./lib/marketing";
import { carriedChunkIds, recentReplyTexts } from "./lib/knowledgeCarry";
import { clearDraft } from "./drafts";
import { recordAgentReply, REPLY_PREVIEW_CHARS } from "./lib/agentStats";
import { chargeAiReply } from "./lib/charge";
import {
  EMPTY_INBOX_COUNTS,
  INBOX_COUNT_KEYS,
  assigneeCounts,
  countsOf,
  deleteConversation,
  insertConversation,
  isAwaitingReply,
  pickCounts,
  searchTextFor,
  noteMessage,
  patchConversation,
  refreshContactSearch,
} from "./lib/inbox";
import { optInReply, optKeyword, optOutReply } from "./lib/optOut";
import { asksSomething, isClosingMessage } from "./lib/closing";
import { noteOptOut, noteReply } from "./lib/marketingStats";
import {
  BOT_REPEAT_LIMIT,
  HANDBACK_AFTER_MINUTES,
  ESCALATION_HOLD_MINUTES,
  WHATSAPP_FREE_FORM_WINDOW_HOURS,
  hasReplyWindow,
  MESSAGE_LIMIT_SESSION_HOURS,
  WHATSAPP_TEXT_LIMIT,
  clampPause,
  pauseLabel,
  isInPage,
} from "./lib/shared";
import {
  AuthError,
  accessOf,
  canSeeThread,
  chatLimit,
  type ChatLimit,
  requireAgent,
  requireArea,
  requireContact,
  requireConversation,
  requirePermission,
  requireWorkspace,
  threadAccess,
} from "./lib/auth";
import { allows } from "./lib/access";
import { friendlySendError } from "./lib/sendErrors";
import { sendOnChannel } from "./lib/channelSend";
import { assignConversation } from "./lib/assignment";
import { pickHandover } from "./handover";
import { deleteContactIfUnused } from "./audience";
import { seedFromVm, seedThread } from "./marketing";
import { memberInWorkspace } from "./team";

// ---------------------------------------------------------------------------
// Dashboard reads
// ---------------------------------------------------------------------------

export const listByWorkspace = query({
  args: {
    workspaceId: v.id("workspaces"),
    agentId: v.optional(v.id("agents")),
    /**
     * Only threads at this status, read through their own index — the
     * inbox's Escalations tab. The agent filter is applied after the read on
     * this path: one status is a short list, and a second index for every
     * pairing of agent and status would be one more to keep for little gain.
     */
    status: v.optional(
      v.union(v.literal("open"), v.literal("escalated"), v.literal("closed"))
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "inbox");
    const limit = args.limit ?? 60;
    const status = args.status;
    const rows = status
      ? (
          await ctx.db
            .query("conversations")
            .withIndex("by_workspace_status", (q) =>
              q.eq("workspaceId", args.workspaceId).eq("status", status)
            )
            .order("desc")
            .take(limit)
        ).filter((row) => !args.agentId || row.agentId === args.agentId)
      : args.agentId
        ? await ctx.db
            .query("conversations")
            .withIndex("by_agent", (q) => q.eq("agentId", args.agentId!))
            .order("desc")
            .take(limit)
        : await ctx.db
            .query("conversations")
            .withIndex("by_workspace_lastMessageAt", (q) =>
              q.eq("workspaceId", args.workspaceId)
            )
            .order("desc")
            .take(limit);

    return await inboxRows(
      ctx,
      args.workspaceId,
      rows.filter((row) => canSeeThread(principal, row))
    );
  },
});

/**
 * The inbox, a page at a time, newest activity first.
 *
 * The bucket picks the index, so the common views read only the rows they
 * show. The other filters narrow inside that range.
 */
export const inboxArgs = {
  workspaceId: v.id("workspaces"),
  paginationOpts: paginationOptsValidator,
  escalations: v.optional(v.boolean()),
  bucket: v.optional(
    v.union(
      v.literal("all"),
      v.literal("open"),
      v.literal("unread"),
      v.literal("closed"),
      v.literal("assigned"),
      v.literal("unassigned")
    )
  ),
  channelType: v.optional(channelType),
  channelId: v.optional(v.id("channels")),
  agentId: v.optional(v.id("agents")),
  stageId: v.optional(v.id("leadStages")),
  tagId: v.optional(v.id("leadTags")),
  handling: v.optional(v.union(v.literal("team"), v.literal("agent"))),
  answeredBy: v.optional(v.id("teamMembers")),
  assignee: v.optional(v.union(v.literal("unassigned"), v.literal("assigned"), v.id("teamMembers"))),
  bots: v.optional(v.union(v.literal("hide"), v.literal("only"))),
  since: v.optional(v.number()),
  until: v.optional(v.number()),
  search: v.optional(v.string()),
};

export const listInbox = query({
  args: inboxArgs,
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "inbox");
    return await inboxPage(ctx, args, chatLimit(principal));
  },
});

/** The conversations a limited role sees, for counting. Bounded: these are one person's. */
async function limitedCounts(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  limit: NonNullable<ChatLimit>
) {
  const totals = await assigneeCounts(ctx, workspaceId, limit.memberId);
  if (!limit.withUnassigned) return totals;
  const unassigned = await assigneeCounts(ctx, workspaceId, undefined);
  for (const key of INBOX_COUNT_KEYS) totals[key] += unassigned[key];
  return totals;
}

const PAGE_SCAN_LIMIT = 300;

export async function inboxPage(
  ctx: QueryCtx,
  args: ObjectType<typeof inboxArgs>,
  limit: ChatLimit = null
) {
  const workspaceId = args.workspaceId;
  const since = args.since ?? 0;
  const unread = args.bucket === "unread";
  const status = args.escalations
    ? ("escalated" as const)
    : args.bucket === "open" || args.bucket === "closed"
      ? args.bucket
      : undefined;
  const term = args.search?.trim().slice(0, 100);

  const assignee =
    args.bucket === "unassigned" ? "unassigned" : args.assignee === "assigned" ? undefined : args.assignee;
  const assignedOnly = args.bucket === "assigned" || args.assignee === "assigned";
  const byAssignee: { member: Id<"teamMembers"> | undefined } | null =
    assignee === "unassigned"
      ? { member: undefined }
      : assignee
        ? { member: assignee }
        : limit && !limit.withUnassigned
          ? { member: limit.memberId }
          : null;
  const channelType = args.channelType;
  const until = args.until;
  const upTo = <R extends IndexRange & { lt(field: "lastMessageAt", value: number): IndexRange }>(
    range: R
  ): IndexRange => (until ? range.lt("lastMessageAt", until) : range);

  const conversations = ctx.db.query("conversations");
  const range = term
    ? conversations.withSearchIndex("search_inbox", (q) => {
        const matched = q.search("searchText", term).eq("workspaceId", workspaceId);
        const byStatus = status ? matched.eq("status", status) : matched;
        const byType = args.channelType
          ? byStatus.eq("channelType", args.channelType)
          : byStatus;
        return args.channelId ? byType.eq("channelId", args.channelId) : byType;
      })
    : unread
      ? conversations
          .withIndex("by_workspace_awaitingAt", (q) =>
            q.eq("workspaceId", workspaceId).gte("awaitingAt", since)
          )
          .order("desc")
      : status
        ? conversations
            .withIndex("by_workspace_status_marketingOnly_lastMessageAt", (q) =>
              upTo(
                q
                  .eq("workspaceId", workspaceId)
                  .eq("status", status)
                  .eq("marketingOnly", undefined)
                  .gte("lastMessageAt", since)
              )
            )
            .order("desc")
        : byAssignee
          ? conversations
              .withIndex("by_workspace_assignedMemberId_lastMessageAt", (q) =>
                upTo(
                  q
                    .eq("workspaceId", workspaceId)
                    .eq("assignedMemberId", byAssignee.member)
                    .gte("lastMessageAt", since)
                )
              )
              .order("desc")
          : channelType
            ? conversations
                .withIndex("by_workspace_marketingOnly_channelType_lastMessageAt", (q) =>
                  upTo(
                    q
                      .eq("workspaceId", workspaceId)
                      .eq("marketingOnly", undefined)
                      .eq("channelType", channelType)
                      .gte("lastMessageAt", since)
                  )
                )
                .order("desc")
            : conversations
                .withIndex("by_workspace_marketingOnly_lastMessageAt", (q) =>
                  upTo(q.eq("workspaceId", workspaceId).eq("marketingOnly", undefined).gte("lastMessageAt", since))
                )
                .order("desc");

  const filtered = range.filter((q) => {
    // A thread a send opened stays out until the person answers it.
    const all = [q.neq(q.field("marketingOnly"), true)];
    if (term && since) all.push(q.gte(q.field("lastMessageAt"), since));
    if (until && (term || unread)) all.push(q.lt(q.field("lastMessageAt"), until));
    if (unread) {
      if (term) all.push(q.eq(q.field("lastMessageRole"), "user"));
      if (status) all.push(q.eq(q.field("status"), status));
      else all.push(q.neq(q.field("status"), "closed"));
      all.push(q.neq(q.field("markedBot"), true));
    }
    if (args.channelType && !term) {
      all.push(q.eq(q.field("channelType"), args.channelType));
    }
    if (args.channelId && !term) {
      all.push(q.eq(q.field("channelId"), args.channelId));
    }
    if (args.agentId) all.push(q.eq(q.field("activeAgentId"), args.agentId));
    if (args.stageId) all.push(q.eq(q.field("leadStageId"), args.stageId));
    if (args.handling === "team") all.push(q.eq(q.field("humanHandling"), true));
    if (args.handling === "agent") all.push(q.neq(q.field("humanHandling"), true));
    if (assignee === "unassigned") {
      all.push(q.eq(q.field("assignedMemberId"), undefined));
    } else if (assignee) {
      all.push(q.eq(q.field("assignedMemberId"), assignee));
    } else if (assignedOnly) {
      all.push(q.neq(q.field("assignedMemberId"), undefined));
    }
    if (args.bots === "hide") all.push(q.neq(q.field("markedBot"), true));
    if (args.bots === "only") all.push(q.eq(q.field("markedBot"), true));
    if (limit) {
      const own = q.eq(q.field("assignedMemberId"), limit.memberId);
      all.push(
        limit.withUnassigned
          ? q.or(own, q.eq(q.field("assignedMemberId"), undefined))
          : own
      );
    }
    return all.length > 0 ? q.and(...all) : true;
  });
  const tagId = args.tagId;
  const answeredBy = args.answeredBy;
  const result = await (
    tagId || answeredBy
      ? filterRows(
          filtered,
          (row) =>
            (!tagId || (row.leadTagIds?.includes(tagId) ?? false)) &&
            (!answeredBy || (row.repliedMemberIds?.includes(answeredBy) ?? false))
        ).paginate({
          ...args.paginationOpts,
          numItems: Math.max(args.paginationOpts.numItems, 300),
          maximumRowsRead: PAGE_SCAN_LIMIT,
        })
      : filtered.paginate({ ...args.paginationOpts, maximumRowsRead: PAGE_SCAN_LIMIT })
  );

  return { ...result, page: await inboxRows(ctx, workspaceId, result.page) };
}

/** Every bucket's size across the whole workspace, from one row. */
export const inboxCounts = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "inbox");
    const limit = chatLimit(principal);
    const counts = limit
      ? await limitedCounts(ctx, args.workspaceId, limit)
      : await ctx.db
          .query("inboxCounts")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
          .unique()
          .then((row) => (row ? pickCounts(row) : EMPTY_INBOX_COUNTS));
    const nobody =
      limit && !limit.withUnassigned
        ? EMPTY_INBOX_COUNTS
        : await assigneeCounts(ctx, args.workspaceId, undefined);
    return {
      ...counts,
      unassigned: nobody.total,
      assigned: Math.max(0, counts.total - nobody.total),
      escalatedUnassigned: nobody.escalated,
      escalatedAssigned: Math.max(0, counts.escalated - nobody.escalated),
    };
  },
});

/**
 * How many threads are escalated, for the badge on the sidebar's Escalations
 * row. Counted off the status index and capped: the sidebar is on every page,
 * and past ninety-nine the badge says "99+" whatever the real number is.
 */
export const escalatedCount = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const principal = await requireWorkspace(ctx, args.workspaceId);
    // The sidebar asks on every page, so a hidden inbox counts nothing rather than throwing.
    if (!allows(accessOf(principal), "inbox", "view")) return 0;
    const limit = chatLimit(principal);
    if (limit) return (await limitedCounts(ctx, args.workspaceId, limit)).escalated;
    const row = await ctx.db
      .query("inboxCounts")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .unique();
    return row?.escalated ?? 0;
  },
});

/**
 * Threads as the inbox lists them: the row, plus who it arrived at, who holds
 * it now, who it is with, and whether they are waiting. Shared with the
 * escalations desk in convex/desk.ts, so the two lists cannot drift apart.
 * The caller has already checked access to the workspace.
 */
export async function inboxRows(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  rows: Doc<"conversations">[]
) {
  const agentNames = new Map<Id<"agents">, string>();
  const nameOf = async (agentId: Id<"agents">) => {
    if (!agentNames.has(agentId)) {
      const agent = await ctx.db.get("agents", agentId);
      agentNames.set(agentId, agent?.workspaceId === workspaceId ? agent.botName : "—");
    }
    return agentNames.get(agentId)!;
  };

  const channelNames = new Map<Id<"channels">, string | null>();
  const channelOf = async (channelId: Id<"channels"> | undefined) => {
    if (!channelId) return null;
    if (!channelNames.has(channelId)) {
      const channel = await ctx.db.get("channels", channelId);
      channelNames.set(
        channelId,
        channel?.workspaceId === workspaceId ? channel.name : null
      );
    }
    return channelNames.get(channelId)!;
  };

  const memberNames = new Map<Id<"teamMembers">, string | null>();
  const memberOf = async (memberId: Id<"teamMembers"> | undefined) => {
    if (!memberId) return null;
    if (!memberNames.has(memberId)) {
      const member = await ctx.db.get("teamMembers", memberId);
      memberNames.set(memberId, member?.workspaceId === workspaceId ? member.name : null);
    }
    return memberNames.get(memberId)!;
  };

  const out = [];
  for (const stored of rows) {
    const row = { ...stored, searchText: undefined };
    const contact = await ctx.db.get("contacts", row.contactId);
    const holderId = row.activeAgentId ?? row.agentId;
    const agentName = await nameOf(row.agentId);
    const activeAgentName = await nameOf(holderId);
    out.push({
      ...row,
      agentName,
      // Who answered last. Differs from agentName once the front desk has
      // routed the conversation on.
      activeAgentName,
      handedOff: holderId !== row.agentId,
      channelName: await channelOf(row.channelId),
      assigneeName: await memberOf(row.assignedMemberId),
      // The person who has the thread while the agent is paused: whoever on
      // the team replied last, else whoever it is assigned to.
      handlerName: row.humanHandling
        ? ((await memberOf(row.repliedMemberIds?.at(-1))) ??
          (await memberOf(row.assignedMemberId)))
        : null,
      contactLabel:
        contact?.name ?? contact?.phone ?? contact?.externalId ?? "Unknown",
      contactExternalId: contact?.externalId,
      // The customer spoke last, so the thread is waiting on somebody. This
      // is what the inbox calls unread.
      awaitingReply: await spokeLast(ctx, row),
    });
  }
  return out;
}

/**
 * Whether the customer has the last word on a thread.
 *
 * Reads the denormalised `lastMessageRole` where it is there, and falls back
 * to the tail of the transcript where it is not — rows written before that
 * field existed. Bounded rather than take(1) because the last row can be a
 * tool call or an internal note, neither of which anybody said.
 */
async function spokeLast(
  ctx: QueryCtx,
  row: Omit<Doc<"conversations">, "searchText">
): Promise<boolean> {
  if (row.lastMessageRole) return isAwaitingReply(row);

  const tail = await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", row._id))
    .order("desc")
    .take(6);
  const spoken = tail.find(
    (message) =>
      (message.kind === "text" || message.kind === "rich") &&
      (message.role === "user" || message.role === "assistant")
  );
  return spoken?.role === "user";
}

/**
 * Open a thread with somebody the workspace already knows, from the inbox.
 *
 * Get-or-create, on the same (contact, agent) key the inbound webhook uses, so
 * "New conversation" on a contact who has written before lands on the thread
 * that already exists rather than forking a second one beside it. No message
 * is sent: this only puts the thread on screen so the composer has somewhere
 * to post to.
 */
export const startFromContact = mutation({
  args: {
    contactId: v.id("contacts"),
    agentId: v.id("agents"),
  },
  handler: async (ctx, args) => {
    const contact = await requireContact(ctx, args.contactId);
    const agent = await requireAgent(ctx, args.agentId);
    if (agent.workspaceId !== contact.workspaceId) {
      throw new ConvexError("That agent belongs to another workspace.");
    }

    const existing = await ctx.db
      .query("conversations")
      .withIndex("by_contact_agent", (q) =>
        q.eq("contactId", args.contactId).eq("agentId", args.agentId)
      )
      .unique();
    if (existing) return { conversationId: existing._id, created: false };

    // Where a reply would go out. A WhatsApp thread with no channel attached
    // can be read but not answered, so prefer a live one and settle for a
    // paused one rather than leaving it unset.
    const channels = await ctx.db
      .query("channels")
      .withIndex("by_agent", (q) => q.eq("agentId", args.agentId))
      .collect();
    const matching = channels.filter((c) => c.type === contact.channelType);
    const channel =
      matching.find((c) => c.status === "active") ?? matching[0] ?? undefined;

    const now = Date.now();
    const conversationId = await insertConversation(ctx, {
      workspaceId: contact.workspaceId,
      agentId: args.agentId,
      activeAgentId: args.agentId,
      handoffCount: 0,
      contactId: args.contactId,
      channelId: channel?._id,
      channelType: contact.channelType,
      status: "open",
      messageCount: 0,
      lastMessageAt: now,
      createdAt: now,
    });
    return { conversationId, created: true };
  },
});

function withAdImageUrl<T extends { imageKey?: string }>(referral: T) {
  return { ...referral, imageUrl: referral.imageKey ? fileUrl(referral.imageKey) : null };
}

export const listMessages = query({
  args: {
    conversationId: v.optional(v.id("conversations")),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!args.conversationId) return [];
    // The desk reads transcripts too — see threadAccess.
    if (!(await threadAccess(ctx, args.conversationId))) return [];
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId!)
      )
      .order("asc")
      .take(args.limit ?? 400);
    return messages.map((message) =>
      message.referral ? { ...message, referral: withAdImageUrl(message.referral) } : message
    );
  },
});

// Resolves the conversation for a web-playground session without creating one,
// so the chat UI can subscribe reactively before the first message is sent.
export const findWebConversation = query({
  args: { agentId: v.id("agents"), sessionId: v.string() },
  handler: async (ctx, args) => {
    await requireAgent(ctx, args.agentId);
    const agent = await ctx.db.get("agents", args.agentId);
    if (!agent) return null;

    const contact = await ctx.db
      .query("contacts")
      .withIndex("by_workspace_external", (q) =>
        q.eq("workspaceId", agent.workspaceId).eq("externalId", args.sessionId)
      )
      .unique();
    if (!contact) return null;

    return await ctx.db
      .query("conversations")
      .withIndex("by_contact_agent", (q) =>
        q.eq("contactId", contact._id).eq("agentId", args.agentId)
      )
      .unique();
  },
});

export const getWithContact = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    // Null for a thread that has left a human agent's desk, as for one that
    // has been deleted: both mean there is nothing here to read any more.
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) return null;
    const { conversation } = access;
    const contact = await ctx.db.get("contacts", conversation.contactId);
    const agent = await ctx.db.get("agents", conversation.agentId);

    // When the customer last spoke. WhatsApp only allows a free-form reply
    // within 24 hours of that, so the composer has to be able to say so
    // before someone types a message that cannot be delivered.
    const inbound = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId)
      )
      .order("desc")
      .take(100);
    const lastInboundAt =
      inbound.find((message) => message.role === "user")?.createdAt ?? null;

    // Judged here rather than in the browser: the server's clock is the one
    // the send path will be measured against, and a component cannot read a
    // clock during render without breaking the purity rule the lint config
    // enforces.
    const freeFormWindowClosed =
      hasReplyWindow(conversation.channelType) &&
      (lastInboundAt === null ||
        Date.now() - lastInboundAt >
          WHATSAPP_FREE_FORM_WINDOW_HOURS * 60 * 60_000);

    const channelDoc = conversation.channelId
      ? await ctx.db.get("channels", conversation.channelId)
      : null;
    const channel =
      channelDoc && channelDoc.workspaceId === conversation.workspaceId
        ? {
            name: channelDoc.name,
            phone:
              channelDoc.whatsapp?.displayPhoneNumber ??
              channelDoc.rcs?.displayPhoneNumber ??
              null,
          }
        : null;

    const assignee = conversation.assignedMemberId
      ? await memberInWorkspace(ctx, conversation.workspaceId, conversation.assignedMemberId)
      : null;
    const assignedBy = conversation.assignedByMemberId
      ? await memberInWorkspace(ctx, conversation.workspaceId, conversation.assignedByMemberId)
      : null;

    const lastReplier = conversation.humanHandling
      ? conversation.repliedMemberIds?.at(-1)
      : undefined;
    const handler = lastReplier
      ? await memberInWorkspace(ctx, conversation.workspaceId, lastReplier)
      : null;

    return {
      conversation,
      contact,
      agent,
      channel,
      adSource: conversation.adSource ? withAdImageUrl(conversation.adSource) : null,
      assignee: assignee ? { name: assignee.name, by: assignedBy?.name ?? null } : null,
      handlerName: conversation.humanHandling
        ? (handler?.name ?? assignee?.name ?? null)
        : null,
      lastInboundAt,
      freeFormWindowClosed,
    };
  },
});

// ---------------------------------------------------------------------------
// Dashboard writes
// ---------------------------------------------------------------------------

export const reset = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    // The guard hands the document back, so there is no second read.
    const conversation = await requireConversation(ctx, args.conversationId);
    requirePermission(await requireWorkspace(ctx, conversation.workspaceId), "canDeleteChats");
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId)
      )
      .collect();
    for (const message of messages) await deleteMessage(ctx, message);

    await patchConversation(ctx, conversation, {
      messageCount: 0,
      status: "open",
      lastMessagePreview: undefined,
      lastMessageRole: undefined,
      lastMessageFrom: undefined,
      lastMessageSender: undefined,
      unreadCount: 0,
      lastMessageAt: Date.now(),
      // Give the thread back to the entry agent. Clearing the transcript alone
      // left whichever specialist the last handoff put in charge still holding
      // it, so the next message skipped the front desk and was answered by an
      // agent nobody had chosen — a "clean" conversation that was anything but,
      // and routing that could not be tested twice in a row.
      activeAgentId: conversation.agentId,
      handoffCount: 0,
    });
    return { success: true };
  },
});

export const setStatus = mutation({
  args: {
    conversationId: v.id("conversations"),
    status: v.union(
      v.literal("open"),
      v.literal("escalated"),
      v.literal("closed")
    ),
  },
  handler: async (ctx, args) => {
    // A human agent resolving their escalation is the commonest caller, and
    // the last one they can make on it: once it is open or closed it has left
    // the desk.
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) throw new AuthError(OFF_THE_DESK);
    await patchConversation(ctx, access.conversation, { status: args.status });
    return { success: true };
  },
});

const OFF_THE_DESK = "This conversation is no longer available here.";

export const remove = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const conversation = await requireConversation(ctx, args.conversationId);
    requirePermission(await requireWorkspace(ctx, conversation.workspaceId), "canDeleteChats");
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId)
      )
      .collect();
    for (const message of messages) await deleteMessage(ctx, message);
    await deleteConversation(ctx, conversation);
    await deleteContactIfUnused(ctx, conversation.contactId);
    return { success: true };
  },
});

// ---------------------------------------------------------------------------
// Replying by hand
//
// A person taking a thread over from the agent — the customer asked something
// the agent should not answer, or escalated and is waiting on a colleague.
// The message goes out over the same channel the agent uses and is recorded as
// an ordinary outgoing message, so the customer sees one voice and the model
// replays it as its own words. `sentByHuman` is the only difference, and it
// exists so the transcript can attribute it.
// ---------------------------------------------------------------------------

/**
 * Everything a manual reply needs, behind the same guard as the rest of the
 * page. An internal query rather than a public one only because nothing but
 * the action below should call it — the caller's identity still propagates
 * here, so `requireConversation` is a real check.
 */
export const manualSendContext = internalQuery({
  args: {
    conversationId: v.id("conversations"),
    targetMessageId: v.optional(v.id("messages")),
  },
  handler: async (ctx, args) => {
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) return null;
    const { conversation, principal } = access;
    const contact = await ctx.db.get("contacts", conversation.contactId);

    const targetDoc = args.targetMessageId
      ? await ctx.db.get("messages", args.targetMessageId)
      : null;
    const target =
      targetDoc && targetDoc.conversationId === conversation._id
        ? {
            messageId: targetDoc._id,
            text: quoteText(targetDoc),
            fromCustomer: targetDoc.role === "user",
            wamid:
              (
                await ctx.db
                  .query("whatsappMessageIds")
                  .withIndex("by_messageId", (q) => q.eq("messageId", targetDoc._id))
                  .first()
              )?.wamid ?? null,
          }
        : null;

    return {
      workspaceId: conversation.workspaceId,
      channelType: conversation.channelType,
      channelId: conversation.channelId ?? null,
      externalId: contact?.externalId ?? null,
      // Attributed to whoever holds the thread, so the message sits with the
      // rest of that agent's replies rather than looking like it came from the
      // entry point.
      agentId: conversation.activeAgentId ?? conversation.agentId,
      // A personal login signs as itself, whatever the composer sent: a human
      // agent as their own card, the owner's account as the Admin card. Only
      // the shared company password picks from the list.
      memberId:
        principal.role === "member"
          ? principal.memberId
          : principal.role === "user"
            ? ((
                await ctx.db
                  .query("teamMembers")
                  .withIndex("by_workspace", (q) =>
                    q.eq("workspaceId", conversation.workspaceId)
                  )
                  .collect()
              ).find((member) => member.isOwner)?._id ?? null)
            : null,
      target,
    };
  },
});

/** Files a hand-typed reply on the thread. Mirrors `leads.recordFollowUp`. */
export const recordManualReply = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    agentId: v.optional(v.id("agents")),
    text: v.string(),
    /** A rich message's Outbound, as JSON; `text` is then its summary. */
    payload: v.optional(v.string()),
    teamMemberId: v.optional(v.id("teamMembers")),
    /** How long this reply keeps the agent quiet. An hour when absent. */
    pauseMinutes: v.optional(v.number()),
    /** Present when it went out over a provider, with the provider's id. */
    sent: v.optional(v.object({ wamid: v.optional(v.string()) })),
    replyTo: v.optional(
      v.object({
        messageId: v.id("messages"),
        text: v.string(),
        fromCustomer: v.boolean(),
      })
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // Checked rather than trusted: the id arrives from the client, and a
    // reply must not be attributed to somebody in another workspace.
    const member = args.teamMemberId
      ? await ctx.db.get("teamMembers", args.teamMemberId)
      : null;
    const sender =
      member && member.workspaceId === args.workspaceId ? member : null;

    // Whoever replies takes the thread, before the reply so the note reads first.
    let conversation = await ctx.db.get("conversations", args.conversationId);
    if (conversation && sender && sender.status !== "inactive") {
      conversation = await assignConversation(ctx, conversation, sender, {
        label: sender.name,
        memberId: sender._id,
      });
    }

    const messageId = await ctx.db.insert("messages", {
      workspaceId: args.workspaceId,
      conversationId: args.conversationId,
      role: "assistant",
      kind: args.payload ? "rich" : "text",
      text: args.text,
      ...(args.payload ? { payload: args.payload } : {}),
      agentId: args.agentId,
      sentByHuman: true,
      teamMemberId: sender?._id,
      ...(args.replyTo ? { replyTo: args.replyTo } : {}),
      createdAt: now,
    });
    const delivery = await noteSent(ctx, messageId, args.sent);

    if (sender) {
      const text = args.text.trim();
      await ctx.db.patch(sender._id, {
        messageCount: sender.messageCount + 1,
        lastActiveAt: now,
        ...(text
          ? { lastReplyText: text.slice(0, REPLY_PREVIEW_CHARS), lastReplyAt: now }
          : {}),
      });
    }

    if (conversation) {
      await noteMessage(
        ctx,
        conversation,
        { from: "team", sender: sender?.name, preview: args.text, at: now, delivery },
        {
        // Replying by hand is the takeover. Anything else would have the agent
        // answer the customer's next message over the top of a colleague who
        // is mid-conversation with them.
        humanHandling: true,
        // Restarts the hold's clock. Someone working a thread keeps it; the
        // sweep only reclaims one nobody has touched.
        humanHandlingAt: now,
        humanHandlingUntil: now + clampPause(args.pauseMinutes) * 60_000,
        heldForTeam: undefined,
        // Latest replier last, so the inbox row can name who has the thread.
        ...(sender
          ? {
              repliedMemberIds: [
                ...(conversation.repliedMemberIds ?? []).filter((id) => id !== sender._id),
                sender._id,
              ],
            }
          : {}),
        }
      );
    }
    return { success: true };
  },
});

/** Hands the thread back to the agent, or takes it over without replying. */
export const setHumanHandling = mutation({
  args: {
    conversationId: v.id("conversations"),
    handling: v.boolean(),
    /** Taking over only: how long for. An hour when absent. */
    pauseMinutes: v.optional(v.number()),
    /** Hold an escalated thread for the team, for the workspace's waiting time. */
    forTeam: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) throw new AuthError(OFF_THE_DESK);
    const now = Date.now();
    if (args.handling && args.forTeam) {
      const workspace = await ctx.db.get("workspaces", access.conversation.workspaceId);
      await holdForTeam(
        ctx,
        access.conversation,
        clampPause(workspace?.holdEscalatedMinutes ?? ESCALATION_HOLD_MINUTES),
        now
      );
      return { success: true };
    }
    await patchConversation(ctx, access.conversation, {
      heldForTeam: undefined,
      humanHandling: args.handling,
      // Cleared rather than left behind: the sweep finds held threads through
      // these fields' indexes, and a stale timestamp on a released thread
      // would keep it in the range forever.
      humanHandlingAt: args.handling ? now : undefined,
      humanHandlingUntil: args.handling
        ? now + clampPause(args.pauseMinutes) * 60_000
        : undefined,
    });
    return { success: true };
  },
});

/** Marks the thread as a bot, which drops its messages unanswered, or clears it. */
export const setBot = mutation({
  args: {
    conversationId: v.id("conversations"),
    bot: v.boolean(),
  },
  handler: async (ctx, args) => {
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) throw new AuthError(OFF_THE_DESK);
    const { conversation } = access;
    if ((conversation.markedBot ?? false) === args.bot) return { success: true };

    const now = Date.now();
    await patchConversation(ctx, conversation, {
      markedBot: args.bot || undefined,
      markedBotAt: args.bot ? now : undefined,
      repeatText: undefined,
      repeatCount: undefined,
    });
    await ctx.db.insert("messages", {
      workspaceId: conversation.workspaceId,
      conversationId: conversation._id,
      role: "system",
      kind: "note",
      text: args.bot
        ? "Marked as a bot. Its messages are now ignored and no agent answers it."
        : "No longer marked as a bot. The agent answers it again.",
      createdAt: now,
    });
    return { success: true };
  },
});

/**
 * Hands back every thread a person took over and then left alone.
 *
 * Run from a cron. Taking a thread over is one click and giving it back is
 * another, and the second is the one that gets forgotten — which leaves the
 * customer messaging a thread no agent will answer and no colleague is
 * reading. The hold expires instead.
 */
export const releaseDormantTakeovers = internalMutation({
  args: { now: v.optional(v.number()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    /* Two clocks on purpose. `args.now` only ever moves the cutoff, so a test
       can wind it forward without that ending up in a stored row; anything
       written keeps the real wall clock, or a swept thread gets a note dated
       an hour into the future. */
    const at = args.now ?? Date.now();
    const now = Date.now();
    const limit = args.limit ?? 100;
    let released = 0;

    /* Holds that carry their own end, soonest first, and capped — a sweep is
       a background job and must not become a full table read. The range
       starts above zero so the index skips every conversation that was never
       held, which is nearly all of them. */
    const due = await ctx.db
      .query("conversations")
      .withIndex("by_humanHandlingUntil", (q) =>
        q.gt("humanHandlingUntil", 0).lte("humanHandlingUntil", at)
      )
      .order("asc")
      .take(limit);
    for (const conversation of due) {
      if (!conversation.humanHandling) {
        // Released some other way without the end being cleared. Take it out
        // of the range, or it is read on every sweep from now on.
        await ctx.db.patch(conversation._id, { humanHandlingUntil: undefined });
        continue;
      }
      await releaseHold(ctx, conversation, now);
      released += 1;
    }

    /* Holds taken before a hold carried its end: the fixed hour, counted from
       the last reply. Oldest first, so the loop stops at the first one still
       inside its hour. */
    const cutoff = at - HANDBACK_AFTER_MINUTES * 60_000;
    const legacy = await ctx.db
      .query("conversations")
      .withIndex("by_humanHandlingAt", (q) => q.gt("humanHandlingAt", 0))
      .order("asc")
      .take(limit);
    for (const conversation of legacy) {
      if (!conversation.humanHandling || conversation.humanHandlingUntil) continue;
      if ((conversation.humanHandlingAt ?? 0) > cutoff) break;
      await releaseHold(ctx, conversation, now);
      released += 1;
    }

    return { released };
  },
});

/**
 * Whether a held thread's pause is over. A hold with no stamp at all predates
 * both fields and is by definition older than any pause, so it is over too.
 */
function holdIsOver(conversation: Doc<"conversations">, now: number): boolean {
  const end =
    conversation.humanHandlingUntil ??
    (conversation.humanHandlingAt
      ? conversation.humanHandlingAt + HANDBACK_AFTER_MINUTES * 60_000
      : 0);
  return end <= now;
}

/**
 * Give a held thread back to the agent, and say so in the thread.
 *
 * Written into the thread rather than done silently. Whoever opens it next
 * needs to know why the agent started answering again, and the alternative —
 * a colleague discovering it from the customer — is how people stop trusting
 * the takeover at all. "note" is internal, so the customer never sees this.
 */
async function releaseHold(
  ctx: MutationCtx,
  conversation: Doc<"conversations">,
  now: number
) {
  const minutes =
    conversation.humanHandlingUntil && conversation.humanHandlingAt
      ? Math.round(
          (conversation.humanHandlingUntil - conversation.humanHandlingAt) /
            60_000
        )
      : HANDBACK_AFTER_MINUTES;

  await patchConversation(ctx, conversation, {
    humanHandling: false,
    humanHandlingAt: undefined,
    humanHandlingUntil: undefined,
    heldForTeam: undefined,
  });
  await ctx.db.insert("messages", {
    workspaceId: conversation.workspaceId,
    conversationId: conversation._id,
    role: "system",
    kind: "note",
    text: conversation.heldForTeam
      ? `Handed back to the agent automatically — nobody from the team replied to the escalation within ${pauseLabel(minutes)}. Hold it for the team again to stop the agent answering.`
      : `Handed back to the agent automatically — nobody replied by hand for ${pauseLabel(minutes)}. Take it over again to stop the agent answering.`,
    createdAt: now,
  });
}

/**
 * Sends a message a person typed, and records it.
 *
 * An action rather than a mutation because WhatsApp has to be called: the row
 * is only written once the send succeeded, so a transcript never shows a
 * colleague's reply that never arrived. Failures come back as `error` for the
 * composer to show — the commonest by far being WhatsApp's 24-hour rule, which
 * no amount of retrying will get around.
 */
export const sendManualReply = action({
  args: {
    conversationId: v.id("conversations"),
    text: v.string(),
    /**
     * Which colleague is sending it. A label on the message, not a
     * permission — see the note at the top of convex/team.ts. Ignored for a
     * human agent signed in on the desk, who always sends as themselves.
     */
    teamMemberId: v.optional(v.id("teamMembers")),
    /** How long the reply keeps the agent quiet. An hour when absent. */
    pauseMinutes: v.optional(v.number()),
    /** The message this one quotes. */
    replyToMessageId: v.optional(v.id("messages")),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; error?: string }> => {
    const body = args.text.trim().slice(0, WHATSAPP_TEXT_LIMIT);
    if (!body) return { ok: false, error: "Type a message first." };

    const context = await ctx.runQuery(internal.conversations.manualSendContext, {
      conversationId: args.conversationId,
      targetMessageId: args.replyToMessageId,
    });
    if (!context) {
      return { ok: false, error: "This conversation is no longer available." };
    }

    let sent: { wamid?: string } | undefined;
    if (!isInPage(context.channelType)) {
      if (!context.channelId || !context.externalId) {
        return {
          ok: false,
          error:
            "This thread has no channel attached, so there is nowhere to send it.",
        };
      }
      const result = await sendOnChannel(ctx, context.channelType, {
        channelId: context.channelId,
        to: context.externalId,
        message: { kind: "text", body },
        source: "human",
        conversationId: args.conversationId,
        ...(context.channelType === "whatsapp" && context.target?.wamid
          ? { replyTo: context.target.wamid }
          : {}),
      });
      if (!result.ok) {
        return {
          ok: false,
          error: friendlySendError(context.channelType, result.error),
        };
      }
      sent = { wamid: result.wamid };
    }
    // On the web widget there is nothing to post to: recording the message is
    // the delivery, and the visitor's open subscription renders it. Same
    // reasoning as the follow-up desk in convex/followUp.ts.

    await ctx.runMutation(internal.conversations.recordManualReply, {
      workspaceId: context.workspaceId,
      conversationId: args.conversationId,
      agentId: context.agentId,
      text: body,
      teamMemberId: context.memberId ?? args.teamMemberId,
      pauseMinutes: args.pauseMinutes,
      sent,
      ...(context.target
        ? {
            replyTo: {
              messageId: context.target.messageId,
              text: context.target.text,
              fromCustomer: context.target.fromCustomer,
            },
          }
        : {}),
    });

    return { ok: true };
  },
});

/** Reacts to a message on WhatsApp as the business. An empty emoji removes it. */
export const sendReaction = action({
  args: {
    conversationId: v.id("conversations"),
    messageId: v.id("messages"),
    emoji: v.string(),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; error?: string }> => {
    const emoji = args.emoji.trim();
    if (emoji.length > 16) return { ok: false, error: "Pick a single emoji." };

    const context = await ctx.runQuery(internal.conversations.manualSendContext, {
      conversationId: args.conversationId,
      targetMessageId: args.messageId,
    });
    if (!context?.target) {
      return { ok: false, error: "That message is no longer available." };
    }
    if (context.channelType !== "whatsapp" || !context.channelId || !context.externalId) {
      return { ok: false, error: "Reactions can only be sent on WhatsApp." };
    }
    if (!context.target.wamid) {
      return { ok: false, error: "This message cannot be reacted to on WhatsApp." };
    }

    const sent: { ok: boolean; error?: string } = await ctx.runAction(
      internal.whatsapp.sendOutbound,
      {
        channelId: context.channelId,
        to: context.externalId,
        message: { kind: "reaction", messageId: context.target.wamid, emoji },
        source: "human",
        conversationId: args.conversationId,
      }
    );
    if (!sent.ok) {
      return { ok: false, error: friendlySendError("whatsapp", sent.error) };
    }

    await ctx.runMutation(internal.conversations.recordTeamReaction, {
      messageId: args.messageId,
      emoji,
    });
    return { ok: true };
  },
});

export const agentStaysQuiet = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    agentId: v.id("agents"),
    externalId: v.string(),
  },
  handler: async (ctx, args): Promise<boolean> => {
    const contact = await ctx.db
      .query("contacts")
      .withIndex("by_workspace_external", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("externalId", args.externalId)
      )
      .unique();
    if (!contact) return false;
    const conversation = await ctx.db
      .query("conversations")
      .withIndex("by_contact_agent", (q) =>
        q.eq("contactId", contact._id).eq("agentId", args.agentId)
      )
      .unique();
    if (!conversation) return false;
    if (conversation.markedBot) return true;
    return conversation.humanHandling === true && !holdIsOver(conversation, Date.now());
  },
});

export const typingTarget = internalQuery({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) return null;
    const { conversation } = access;
    if (conversation.channelType !== "whatsapp" || !conversation.channelId) return null;

    const recent = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .take(50);
    const inbound = recent.find((message) => message.role === "user");
    if (!inbound || Date.now() - inbound.createdAt > 24 * 60 * 60_000) return null;

    const link = await ctx.db
      .query("whatsappMessageIds")
      .withIndex("by_messageId", (q) => q.eq("messageId", inbound._id))
      .first();
    return link ? { channelId: conversation.channelId, wamid: link.wamid } : null;
  },
});

export const sendTyping = action({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args): Promise<null> => {
    const target = await ctx.runQuery(internal.conversations.typingTarget, args);
    if (target) await ctx.runAction(internal.whatsapp.showTyping, target);
    return null;
  },
});

export const recordTeamReaction = internalMutation({
  args: { messageId: v.id("messages"), emoji: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.messageId, { teamReaction: args.emoji || undefined });
  },
});

// ---------------------------------------------------------------------------
// Runtime internals
// ---------------------------------------------------------------------------

/**
 * The model-facing text of a rich row, or null when there is nothing stored to
 * read it from — in which case the caller falls back to the summary.
 */
function richHistoryText(
  kind: string,
  payload: string | undefined
): string | null {
  if (kind !== "rich" || !payload) return null;
  try {
    return historyText(JSON.parse(payload) as Outbound);
  } catch {
    return null;
  }
}

const QUOTE_LABEL: Record<string, string> = {
  image: "📷 Photo",
  video: "🎥 Video",
  audio: "🎤 Voice note",
  document: "📄 Document",
  sticker: "Sticker",
};

/** The line a quoted reply shows for the message it answers. */
function quoteText(message: Doc<"messages">): string {
  if (message.payload) {
    try {
      const rich = JSON.parse(message.payload) as Outbound;
      if (rich.kind === "media") {
        return rich.caption?.trim() || rich.transcript?.trim() || QUOTE_LABEL[rich.media];
      }
      if (message.role === "user") return historyText(rich);
    } catch {
      // Falls through to the stored text.
    }
  }
  return (message.text ?? "").slice(0, 300);
}

async function quotedMessage(
  ctx: MutationCtx,
  conversationId: Id<"conversations">,
  wamid: string
): Promise<Doc<"messages"> | null> {
  const link = await ctx.db
    .query("whatsappMessageIds")
    .withIndex("by_wamid", (q) => q.eq("wamid", wamid))
    .first();
  if (!link || link.conversationId !== conversationId) return null;
  return await ctx.db.get("messages", link.messageId);
}

// Upserts the contact, gets-or-creates the conversation, records the inbound
// message and returns the replay history — all in one transaction so
// concurrent inbound webhooks can't fork a conversation.
export const startTurn = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    agentId: v.id("agents"),
    channelId: v.optional(v.id("channels")),
    channelType: channelType,
    externalId: v.string(),
    contactName: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    text: v.string(),
    inbound: v.optional(
      v.object({
        payload: v.optional(v.string()),
        preview: v.string(),
        wamid: v.optional(v.string()),
        replyToWamid: v.optional(v.string()),
        referral: v.optional(adReferral),
      })
    ),
    historyLimit: v.number(),
    messageLimit: v.optional(v.number()),
    quietOnClosing: v.optional(v.boolean()),
    marketingReply: v.optional(
      v.object({
        seed: v.array(
          v.object({
            text: v.string(),
            createdAt: v.number(),
            agentId: v.union(v.string(), v.null()),
            delivery: v.union(
              v.literal("pending"),
              v.literal("sent"),
              v.literal("delivered"),
              v.literal("read"),
              v.literal("failed"),
              v.null()
            ),
            shown: v.any(),
          })
        ),
        replyAgentId: v.union(v.string(), v.null()),
        campaign: v.union(v.string(), v.null()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    let contact = await ctx.db
      .query("contacts")
      .withIndex("by_workspace_external", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("externalId", args.externalId)
      )
      .unique();

    if (!contact) {
      const contactId = await ctx.db.insert("contacts", {
        workspaceId: args.workspaceId,
        externalId: args.externalId,
        channelType: args.channelType,
        name: args.contactName,
        phone: args.contactPhone,
        attributes: [],
        source: args.channelType === "voice" || args.channelType === "phone" ? "web" : args.channelType,
        lastSeenAt: now,
        lastInboundAt: now,
        createdAt: now,
      });
      contact = (await ctx.db.get("contacts", contactId))!;
    } else {
      await ctx.db.patch(contact._id, {
        lastSeenAt: now,
        lastInboundAt: now,
        name: contact.name ?? args.contactName,
        phone: contact.phone ?? args.contactPhone,
        audienceOnly: undefined,
      });
    }

    let conversation = await ctx.db
      .query("conversations")
      .withIndex("by_contact_agent", (q) =>
        q.eq("contactId", contact!._id).eq("agentId", args.agentId)
      )
      .unique();
    // The widget's sign-up questions are not a conversation yet, so the first
    // real message still counts as a fresh start — unless the intake already
    // ended on the welcome menu.
    let lastActivityAt =
      conversation &&
      !(
        conversation.intakeAt &&
        conversation.marketingOnly &&
        conversation.lastMessageRole === "user"
      )
        ? conversation.lastMessageAt
        : 0;

    if (!conversation) {
      const conversationId = await insertConversation(ctx, {
        workspaceId: args.workspaceId,
        agentId: args.agentId,
        // A brand new conversation is held by whoever the channel points at —
        // normally the front desk, until it routes the turn onwards.
        activeAgentId: args.agentId,
        handoffCount: 0,
        contactId: contact._id,
        channelId: args.channelId,
        channelType: args.channelType,
        status: "open",
        messageCount: 0,
        lastMessageAt: now,
        createdAt: now,
      });
      conversation = (await ctx.db.get("conversations", conversationId))!;
      // Somebody writing in for the first time may be answering a campaign,
      // greeting or reminder, which only the send log holds until now.
      if (args.channelType === "whatsapp") {
        lastActivityAt = await seedThread(ctx, conversation, now);
        conversation = (await ctx.db.get("conversations", conversationId))!;
      }
    }

    if (args.marketingReply && args.marketingReply.seed.length > 0 && !conversation.markedBot) {
      const fresh = conversation.messageCount === 0;
      const seededAt = await seedFromVm(ctx, conversation, args.marketingReply);
      if (fresh) lastActivityAt = seededAt;
      conversation = (await ctx.db.get("conversations", conversation._id))!;
    }

    if (conversation.markedBot) {
      return { blocked: true as const, conversationId: conversation._id };
    }

    // A pause that has run out ends here, on the customer's next message,
    // rather than whenever the sweep next comes round — which is every fifteen
    // minutes, and a customer on a fifteen-minute pause should not wait up to
    // twice that for an answer.
    let humanHandling = conversation.humanHandling ?? false;
    if (humanHandling && holdIsOver(conversation, now)) {
      await releaseHold(ctx, conversation, now);
      humanHandling = false;
    }

    let historyLimit = args.historyLimit;
    const activeId = conversation.activeAgentId ?? conversation.agentId;
    if (activeId && activeId !== args.agentId) {
      const active = await ctx.db.get("agents", activeId);
      if (active && active.status !== "paused") {
        historyLimit = Math.max(historyLimit, active.historyLimit);
      }
    }

    // History must be read before the new message is inserted.
    const priorMessages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversation!._id)
      )
      .order("desc")
      .take(historyLimit * 2);

    const lastSaid = priorMessages.find((m) => m.role === "user" || m.role === "assistant");
    const repliesToMarketing =
      lastSaid?.role === "assistant" &&
      (await ctx.db
        .query("marketingSends")
        .withIndex("by_messageId", (q) => q.eq("messageId", lastSaid._id))
        .first()) !== null;

    const replayed = priorMessages
      .filter(
        (m) =>
          (m.kind === "text" || m.kind === "rich") &&
          (m.role === "user" || m.role === "assistant")
      )
      .reverse()
      .slice(-historyLimit);

    const teamNames = new Map<Id<"teamMembers">, string>();
    for (const m of replayed) {
      if (!m.sentByHuman || !m.teamMemberId || teamNames.has(m.teamMemberId)) continue;
      const member = await ctx.db.get("teamMembers", m.teamMemberId);
      if (member) teamNames.set(m.teamMemberId, member.name);
    }

    const history = replayed
      .map((m) => {
        // A rich message's stored text is its transcript summary, which spells
        // the options out in brackets. Replaying that taught the model to type
        // "[list: A | B]" at customers, so the model gets the sentence the
        // customer actually read and no control syntax at all.
        const content =
          (m.role === "user" ? m.text : null) ??
          richHistoryText(m.kind, m.payload) ??
          m.text ??
          "";
        // Unlabelled, a colleague's "Hi, I'm Ali" reads as the agent's own
        // words, and the model decides the customer must be Ali.
        const sender = m.teamMemberId ? teamNames.get(m.teamMemberId) : undefined;
        return {
          role: m.role as "user" | "assistant",
          content:
            m.sentByHuman && content
              ? `(Written by ${sender ?? "a colleague"} from our team, not by you and not by the customer.)\n${content}`
              : content,
        };
      })
      .filter((m) => m.content.length > 0);

    const inbound = args.inbound;
    const quoted = inbound?.replyToWamid
      ? await quotedMessage(ctx, conversation._id, inbound.replyToWamid)
      : null;
    const replyTo = quoted
      ? {
          messageId: quoted._id,
          text: quoteText(quoted),
          fromCustomer: quoted.role === "user",
        }
      : undefined;

    const inboundId = await ctx.db.insert("messages", {
      workspaceId: args.workspaceId,
      conversationId: conversation._id,
      role: "user",
      kind: inbound?.payload ? "rich" : "text",
      text: args.text,
      ...(inbound?.payload ? { payload: inbound.payload } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(inbound?.referral ? { referral: inbound.referral } : {}),
      createdAt: now,
    });
    if (inbound?.wamid) {
      await linkWamids(
        ctx,
        { _id: inboundId, workspaceId: args.workspaceId, conversationId: conversation._id },
        [inbound.wamid]
      );
    }

    const repeatText = (inbound?.payload ?? args.text)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    const repeatCount =
      repeatText === conversation.repeatText
        ? (conversation.repeatCount ?? 0) + 1
        : 1;
    const caughtAsBot = repeatCount > BOT_REPEAT_LIMIT;

    const noted = await noteMessage(
      ctx,
      conversation,
      { from: "customer", preview: inbound?.preview ?? args.text, at: now },
      {
      channelId: conversation.channelId ?? args.channelId,
      repeatText,
      repeatCount,
      ...(inbound?.referral && !conversation.adSource
        ? { adSource: { ...inbound.referral, at: now } }
        : {}),
      ...(caughtAsBot ? { markedBot: true, markedBotAt: now } : {}),
      // A thread the marketing desk opened becomes a real conversation the
      // moment the customer answers it.
      ...(conversation.marketingOnly ? { marketingOnly: undefined } : {}),
      ...(conversation.importedAt
        ? { importedAt: undefined, status: conversation.status === "closed" ? "open" : conversation.status }
        : {}),
      }
    );

    if (caughtAsBot) {
      await ctx.db.insert("messages", {
        workspaceId: args.workspaceId,
        conversationId: conversation._id,
        role: "system",
        kind: "note",
        text: `Blocked as a bot — the same message arrived more than ${BOT_REPEAT_LIMIT} times in a row. Its messages are now ignored and no agent answers it. Unmark it as a bot to let it through again.`,
        createdAt: now,
      });
      return { blocked: true as const, conversationId: conversation._id };
    }

    if (args.channelType === "whatsapp") {
      const keyword = optKeyword(args.text);
      const changes =
        (keyword === "stop" && !contact.optedOutAt) ||
        (keyword === "start" && !!contact.optedOutAt);
      if (keyword && changes) {
        const workspace = await ctx.db.get("workspaces", args.workspaceId);
        const business = workspace?.name ?? "We";
        await ctx.db.patch(contact._id, {
          optedOutAt: keyword === "stop" ? now : undefined,
          optOutReason: keyword === "stop" ? "keyword" : undefined,
        });
        if (keyword === "stop") await noteOptOut(ctx, contact._id, now);
        const reply = keyword === "stop" ? optOutReply(business) : optInReply(business);
        const replyAt = now + 1;
        const agentId = conversation.activeAgentId ?? conversation.agentId;
        const replyMessageId = await ctx.db.insert("messages", {
          workspaceId: args.workspaceId,
          conversationId: conversation._id,
          role: "assistant",
          kind: "text",
          text: reply,
          agentId,
          createdAt: replyAt,
        });
        await noteMessage(ctx, noted, { from: "system", preview: reply, at: replyAt });
        return {
          blocked: true as const,
          conversationId: conversation._id,
          optReply: { text: reply, messageId: replyMessageId },
        };
      }
      const answered = await noteReply(ctx, contact._id, now);
      const reminder = answered?.eventId ? await ctx.db.get("marketingEvents", answered.eventId) : null;
      if (reminder?.campaignId && (reminder.offsetDays ?? 0) <= 0) {
        const event = await ctx.db.get("marketingCampaigns", reminder.campaignId);
        if (event) {
          await ctx.scheduler.runAfter(0, internal.eventGuests.readReply, {
            campaignId: event._id,
            contactId: contact._id,
            workspaceId: args.workspaceId,
            eventTitle: event.title,
            text: args.text,
          });
        }
      }
    }

    const sessionOver =
      !conversation.limitSessionStartedAt ||
      now - conversation.limitSessionStartedAt >=
        MESSAGE_LIMIT_SESSION_HOURS * 60 * 60_000;
    const sessionStartCount = sessionOver
      ? conversation.messageCount
      : (conversation.limitSessionStartCount ?? 0);
    if (sessionOver) {
      await ctx.db.patch(conversation._id, {
        limitSessionStartedAt: now,
        limitSessionStartCount: sessionStartCount,
      });
    }
    const limitReached =
      !!args.messageLimit &&
      conversation.messageCount - sessionStartCount >= args.messageLimit;
    if (limitReached && !conversation.messageLimitReachedAt) {
      await ctx.db.patch(conversation._id, { messageLimitReachedAt: now });
      await ctx.db.insert("messages", {
        workspaceId: args.workspaceId,
        conversationId: conversation._id,
        role: "system",
        kind: "note",
        text: `This conversation reached the workspace limit of ${args.messageLimit} messages in ${MESSAGE_LIMIT_SESSION_HOURS} hours, so the agent has stopped replying. It answers again once the session runs out — answer by hand meanwhile, or raise the limit in Settings.`,
        createdAt: now,
      });
    } else if (!limitReached && conversation.messageLimitReachedAt) {
      await ctx.db.patch(conversation._id, { messageLimitReachedAt: undefined });
    }

    const closing =
      !!args.quietOnClosing &&
      !inbound?.payload &&
      !replyTo &&
      lastSaid?.role === "assistant" &&
      isClosingMessage(
        args.text,
        lastSaid.kind !== "text" || asksSomething(lastSaid.text ?? "")
      );

    return {
      blocked: false as const,
      contactId: contact._id,
      conversationId: conversation._id,
      // Whoever the last handoff left in charge. The engine runs this agent,
      // not necessarily the one the channel points at.
      activeAgentId: conversation.activeAgentId ?? conversation.agentId,
      // Set when a colleague has taken the thread over. The inbound message
      // above is still recorded; the engine reads this and does not answer.
      humanHandling,
      limitReached,
      closing,
      contact: {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
        attributes: contact.attributes,
      },
      history,
      carriedChunkIds: carriedChunkIds(priorMessages),
      recentReplies: recentReplyTexts(priorMessages),
      quoted: replyTo ? { text: replyTo.text, fromCustomer: replyTo.fromCustomer } : null,
      isFirstTurn: conversation.messageCount === 0,
      lastActivityAt,
      repliesToMarketing,
    };
  },
});

/** A customer's reaction lands on the message it reacts to, not as a new row. */
export const recordReaction = internalMutation({
  args: {
    channelId: v.id("channels"),
    wamid: v.string(),
    emoji: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const channel = await ctx.db.get("channels", args.channelId);
    if (!channel) return false;
    const link = await ctx.db
      .query("whatsappMessageIds")
      .withIndex("by_wamid", (q) => q.eq("wamid", args.wamid))
      .first();
    if (!link || link.workspaceId !== channel.workspaceId) return false;
    const message = await ctx.db.get("messages", link.messageId);
    if (!message) return false;
    await ctx.db.patch(message._id, { reaction: args.emoji });
    return true;
  },
});

// Records the tool trace plus the assistant reply produced for one turn.
export const finishTurn = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    // Which agent ended up answering. Recorded on the message so a routed
    // conversation reads correctly weeks later.
    agentId: v.optional(v.id("agents")),
    replyText: v.optional(v.string()),
    errorText: v.optional(v.string()),
    latencyMs: v.optional(v.number()),
    toolCalls: v.array(
      v.object({
        toolName: v.string(),
        toolInput: v.string(),
        toolOutput: v.string(),
        toolOk: v.boolean(),
      })
    ),
    chargeAi: v.optional(v.boolean()),
    knowledgeSourceIds: v.optional(v.array(v.id("knowledgeSources"))),
    knowledgeChunkIds: v.optional(v.array(v.id("knowledgeChunks"))),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    let aiEventId: Id<"billingEvents"> | undefined;
    if (args.chargeAi) {
      const conversation = await ctx.db.get("conversations", args.conversationId);
      if (conversation) {
        aiEventId = await chargeAiReply(ctx, {
          conversation,
          preview: args.replyText,
          since: now - (args.latencyMs ?? 0),
        });
      }
    }

    for (const call of args.toolCalls) {
      await ctx.db.insert("messages", {
        workspaceId: args.workspaceId,
        conversationId: args.conversationId,
        role: "system",
        kind: "tool",
        toolName: call.toolName,
        toolInput: call.toolInput,
        toolOutput: call.toolOutput,
        toolOk: call.toolOk,
        createdAt: now,
      });
    }

    if (args.errorText) {
      await ctx.db.insert("messages", {
        workspaceId: args.workspaceId,
        conversationId: args.conversationId,
        role: "system",
        kind: "error",
        text: args.errorText,
        createdAt: now,
      });
    }

    let replyMessageId: Id<"messages"> | undefined;
    if (args.replyText) {
      const conversation = await ctx.db.get(
        "conversations",
        args.conversationId
      );
      const delivery =
        conversation && !isInPage(conversation.channelType) ? ("pending" as const) : undefined;
      replyMessageId = await ctx.db.insert("messages", {
        workspaceId: args.workspaceId,
        conversationId: args.conversationId,
        role: "assistant",
        kind: "text",
        text: args.replyText,
        agentId: args.agentId,
        latencyMs: args.latencyMs,
        delivery,
        deliveryAt: delivery ? now : undefined,
        knowledgeSourceIds: args.knowledgeSourceIds?.length
          ? args.knowledgeSourceIds
          : undefined,
        knowledgeChunkIds: args.knowledgeChunkIds?.length
          ? args.knowledgeChunkIds
          : undefined,
        createdAt: now,
      });
      await recordAgentReply(ctx, args.workspaceId, args.agentId, {
        at: now,
        text: args.replyText,
        latencyMs: args.latencyMs,
      });
      if (conversation) {
        const agent = args.agentId ? await ctx.db.get("agents", args.agentId) : null;
        await noteMessage(ctx, conversation, {
          from: "agent",
          sender: agent?.botName,
          preview: args.replyText,
          at: now,
          latencyMs: args.latencyMs,
          delivery,
        });
      }
    }

    await clearDraft(ctx, args.conversationId);

    return { success: true, replyMessageId, aiEventId };
  },
});

/**
 * Moves the conversation to another agent and leaves a trace of why.
 *
 * The conversation's `agentId` deliberately does not move: it is the channel's
 * entry point and the key the next inbound message is looked up by. Only
 * `activeAgentId` follows the handoff.
 */
export const recordHandoff = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    fromAgentId: v.id("agents"),
    toAgentId: v.id("agents"),
    fromBotName: v.string(),
    toBotName: v.string(),
    reason: v.string(),
    summary: v.string(),
  },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get("conversations", args.conversationId);
    if (!conversation) return { success: false };

    await ctx.db.patch(args.conversationId, {
      activeAgentId: args.toAgentId,
      handoffCount: (conversation.handoffCount ?? 0) + 1,
    });

    await ctx.db.insert("messages", {
      workspaceId: args.workspaceId,
      conversationId: args.conversationId,
      role: "system",
      kind: "handoff",
      agentId: args.toAgentId,
      text: `${args.fromBotName} → ${args.toBotName}: ${args.reason}`,
      toolName: "transfer_to_agent",
      toolInput: JSON.stringify({
        from: args.fromBotName,
        to: args.toBotName,
        reason: args.reason,
        summary: args.summary,
      }),
      toolOk: true,
      createdAt: Date.now(),
    });

    return { success: true };
  },
});

/**
 * Record a message the customer was shown that is not prose — buttons, a list,
 * media, a pin, a card.
 *
 * Written on every channel, WhatsApp included, where the same message also
 * goes out over the wire. The transcript, the web chat and the model's own
 * replayed history all read from this table, so a rich message that was only
 * sent would be invisible to all three: the team could not see what the
 * customer was shown, and the agent would offer the same menu again next turn.
 */
export const recordRichMessage = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    agentId: v.optional(v.id("agents")),
    /** One line, for the transcript preview and for history replay. */
    summary: v.string(),
    payload: v.string(),
    sent: v.optional(v.object({ wamid: v.optional(v.string()) })),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const messageId = await ctx.db.insert("messages", {
      workspaceId: args.workspaceId,
      conversationId: args.conversationId,
      role: "assistant",
      kind: "rich",
      text: args.summary,
      payload: args.payload,
      agentId: args.agentId,
      createdAt: now,
    });
    const delivery = await noteSent(ctx, messageId, args.sent);
    await recordAgentReply(ctx, args.workspaceId, args.agentId, { at: now });

    const conversation = await ctx.db.get("conversations", args.conversationId);
    if (conversation) {
      const agent = args.agentId ? await ctx.db.get("agents", args.agentId) : null;
      await noteMessage(ctx, conversation, {
        from: "agent",
        sender: agent?.botName,
        preview: args.summary,
        at: now,
        delivery,
      });
    }
    return { success: true };
  },
});

/**
 * What answering a thread from outside a customer message needs: a form
 * submitted or an offer played on a link an agent sent.
 *
 * `agentId` is the entry agent, not whoever holds the thread, because it is
 * the key `startTurn` finds the conversation by — the engine then picks up the
 * active agent itself, exactly as for an inbound message.
 */
export const eventContext = internalQuery({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get("conversations", args.conversationId);
    if (!conversation) return null;
    const contact = await ctx.db.get("contacts", conversation.contactId);
    if (!contact) return null;
    return {
      workspaceId: conversation.workspaceId,
      agentId: conversation.agentId,
      channelType: conversation.channelType,
      channelId: conversation.channelId ?? null,
      externalId: contact.externalId,
      contactName: contact.name ?? null,
      contactPhone: contact.phone ?? null,
    };
  },
});

/**
 * Files something the customer did elsewhere as their turn, without an agent
 * answering it — the Magic apps' results when replying is switched off.
 *
 * Their own turn rather than a note because it is theirs, and because only
 * text rows reach the model: the agent has to see the answers next time they
 * write, or it will ask for them all over again.
 */
export const recordCustomerEvent = internalMutation({
  args: { conversationId: v.id("conversations"), text: v.string() },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get("conversations", args.conversationId);
    if (!conversation) return { success: false };
    const now = Date.now();
    await ctx.db.insert("messages", {
      workspaceId: conversation.workspaceId,
      conversationId: conversation._id,
      role: "user",
      kind: "text",
      text: args.text,
      createdAt: now,
    });
    await noteMessage(
      ctx,
      conversation,
      { from: "customer", preview: args.text, at: now },
      conversation.marketingOnly ? { marketingOnly: undefined } : {}
    );
    return { success: true };
  },
});

export const markEscalated = internalMutation({
  args: {
    conversationId: v.id("conversations"),
    agentId: v.optional(v.id("agents")),
    department: v.optional(escalationDepartment),
  },
  handler: async (ctx, args): Promise<{ assignedTo: string | null }> => {
    let conversation = await ctx.db.get("conversations", args.conversationId);
    if (!conversation) return { assignedTo: null };
    conversation = await patchConversation(ctx, conversation, {
      status: "escalated",
      escalationDepartment: args.department,
    });

    const current = conversation.assignedMemberId
      ? await ctx.db.get("teamMembers", conversation.assignedMemberId)
      : null;
    let assignedTo: string | null = null;
    let pauseMinutes: number | undefined;
    if (current && current.status !== "inactive") {
      assignedTo = current.name;
    } else {
      const picked = await pickHandover(ctx, conversation, args.agentId, args.department);
      if (picked) {
        conversation = await assignConversation(ctx, conversation, picked.member, {
          label: `the handover rule "${picked.rule.name}"`,
        });
        assignedTo = picked.member.name;
        if (picked.rule.pauseAgent) pauseMinutes = clampPause(picked.rule.pauseMinutes);
      }
    }

    if (pauseMinutes === undefined && !conversation.humanHandling) {
      const workspace = await ctx.db.get("workspaces", conversation.workspaceId);
      if (workspace?.holdEscalated) {
        pauseMinutes = clampPause(workspace.holdEscalatedMinutes ?? ESCALATION_HOLD_MINUTES);
      }
    }
    if (pauseMinutes !== undefined) {
      await holdForTeam(ctx, conversation, pauseMinutes, Date.now());
    }
    return { assignedTo };
  },
});

async function holdForTeam(
  ctx: MutationCtx,
  conversation: Doc<"conversations">,
  minutes: number,
  now: number
) {
  await patchConversation(ctx, conversation, {
    humanHandling: true,
    humanHandlingAt: now,
    humanHandlingUntil: now + minutes * 60_000,
    heldForTeam: true,
  });
  await ctx.db.insert("messages", {
    workspaceId: conversation.workspaceId,
    conversationId: conversation._id,
    role: "system",
    kind: "note",
    text: `Waiting for the team — the agent stays quiet until someone replies, or answers again after ${pauseLabel(minutes)} if nobody does.`,
    createdAt: now,
  });
}

/** Hands the thread to a team member, or takes it off whoever has it. */
export const assign = mutation({
  args: {
    conversationId: v.id("conversations"),
    memberId: v.union(v.id("teamMembers"), v.null()),
  },
  handler: async (ctx, args) => {
    const access = await threadAccess(ctx, args.conversationId);
    if (!access) throw new AuthError(OFF_THE_DESK);
    const { conversation, principal } = access;
    // Taking a thread, or letting go of one's own, needs no permission.
    const ownMove =
      principal.role === "member" &&
      (args.memberId === principal.memberId ||
        (args.memberId === null && conversation.assignedMemberId === principal.memberId));
    if (!ownMove) requirePermission(principal, "canAssignOthers");

    const member = args.memberId
      ? await memberInWorkspace(ctx, conversation.workspaceId, args.memberId)
      : null;
    if (args.memberId && (!member || member.status === "inactive")) {
      throw new ConvexError("That team member cannot take conversations.");
    }

    const byMember =
      principal.role === "member"
        ? await ctx.db.get("teamMembers", principal.memberId)
        : null;
    await assignConversation(ctx, conversation, member, {
      label: byMember?.name ?? principal.label,
      memberId: byMember?._id,
    });
    return { success: true };
  },
});

export const saveContactDetail = internalMutation({
  args: {
    contactId: v.id("contacts"),
    field: v.string(),
    value: v.string(),
  },
  handler: async (ctx, args) => {
    const contact = await ctx.db.get("contacts", args.contactId);
    if (!contact) return { success: false };

    const field = args.field.trim().toLowerCase();
    const value = args.value.trim();
    if (!value) return { success: false };

    const known: Record<string, keyof Doc<"contacts">> = {
      name: "name",
      full_name: "name",
      phone: "phone",
      email: "email",
      company: "company",
      company_name: "company",
    };

    // A birthday the customer mentions is what the marketing desk wishes on,
    // so it goes to the indexed field rather than into free-form attributes.
    // One the parser cannot read falls through and is kept as an attribute,
    // so what they said is not lost.
    if (["birthday", "date_of_birth", "dob", "birth_date"].includes(field)) {
      const birthday = normaliseBirthday(value);
      if (birthday) {
        await ctx.db.patch(args.contactId, { birthday });
        return { success: true, stored: "birthday" };
      }
    }

    if (known[field]) {
      await ctx.db.patch(args.contactId, { [known[field]]: value });
      await refreshContactSearch(ctx, args.contactId);
      return { success: true, stored: known[field] };
    }

    const attributes = contact.attributes.filter((a) => a.key !== args.field);
    attributes.push({ key: args.field, value });
    await ctx.db.patch(args.contactId, { attributes: attributes.slice(-40) });
    return { success: true, stored: args.field };
  },
});

export const getContactInternal = internalQuery({
  args: { contactId: v.id("contacts") },
  handler: async (ctx, args) => {
    return await ctx.db.get("contacts", args.contactId);
  },
});

export const listContacts = query({
  args: { workspaceId: v.id("workspaces"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    return await ctx.db
      .query("contacts")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .order("desc")
      .take(args.limit ?? 100);
  },
});

export const updateContact = mutation({
  args: {
    contactId: v.id("contacts"),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    company: v.optional(v.string()),
    attributes: v.optional(v.array(kvPair)),
  },
  handler: async (ctx, args) => {
    await requireContact(ctx, args.contactId);
    const { contactId, ...rest } = args;
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest)) {
      if (value !== undefined) patch[key] = value;
    }
    await ctx.db.patch(contactId, patch);
    await refreshContactSearch(ctx, contactId);
    return { success: true };
  },
});

export type ConversationId = Id<"conversations">;

const RECOUNT_BATCH = 100;

/**
 * Rebuilds every workspace's inbox counts from its conversations. Daily from
 * the cron, so a write that slipped past the helper cannot leave them wrong
 * for long. With `fields`, it also fills the inbox fields older rows lack.
 */
export const recountInbox = internalMutation({
  args: {
    fields: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("workspaces")
      .paginate({ numItems: 20, cursor: args.cursor ?? null });
    for (const workspace of page.page) {
      await ctx.scheduler.runAfter(0, internal.conversations.recountInboxForWorkspace, {
        workspaceId: workspace._id,
        fields: args.fields ?? false,
        cursor: null,
        totals: EMPTY_INBOX_COUNTS,
        byMember: [],
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.conversations.recountInbox, {
        fields: args.fields,
        cursor: page.continueCursor,
      });
    }
    return { workspaces: page.page.length, done: page.isDone };
  },
});

const countsValidator = v.object({
  total: v.number(),
  open: v.number(),
  escalated: v.number(),
  closed: v.number(),
  unread: v.number(),
  escalatedUnread: v.number(),
  team: v.number(),
  bots: v.number(),
});

export const recountInboxForWorkspace = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    fields: v.boolean(),
    cursor: v.union(v.string(), v.null()),
    totals: countsValidator,
    byMember: v.optional(
      v.array(
        v.object({ memberId: v.optional(v.id("teamMembers")), counts: countsValidator })
      )
    ),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("conversations")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .paginate({ numItems: RECOUNT_BATCH, cursor: args.cursor });

    const totals = { ...args.totals };
    const byMember = (args.byMember ?? []).map((entry) => ({
      memberId: entry.memberId,
      counts: { ...entry.counts },
    }));
    for (const conversation of page.page) {
      const current = args.fields
        ? await fillInboxFields(ctx, conversation)
        : conversation;
      const counts = countsOf(current);
      let entry = byMember.find((e) => e.memberId === current.assignedMemberId);
      if (!entry) {
        entry = { memberId: current.assignedMemberId, counts: { ...EMPTY_INBOX_COUNTS } };
        byMember.push(entry);
      }
      for (const key of INBOX_COUNT_KEYS) {
        totals[key] += counts[key];
        entry.counts[key] += counts[key];
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.conversations.recountInboxForWorkspace, {
        ...args,
        cursor: page.continueCursor,
        totals,
        byMember,
      });
      return;
    }

    const row = await ctx.db
      .query("inboxCounts")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .unique();
    if (row) await ctx.db.patch(row._id, totals);
    else await ctx.db.insert("inboxCounts", { workspaceId: args.workspaceId, ...totals });

    const existing = await ctx.db
      .query("inboxAssigneeCounts")
      .withIndex("by_workspace_member", (q) => q.eq("workspaceId", args.workspaceId))
      .take(1000);
    for (const old of existing) {
      if (!byMember.some((e) => e.memberId === old.memberId)) await ctx.db.delete(old._id);
    }
    for (const entry of byMember) {
      const old = existing.find((e) => e.memberId === entry.memberId);
      if (old) await ctx.db.patch(old._id, entry.counts);
      else {
        await ctx.db.insert("inboxAssigneeCounts", {
          workspaceId: args.workspaceId,
          memberId: entry.memberId,
          ...entry.counts,
        });
      }
    }
  },
});

async function fillInboxFields(
  ctx: MutationCtx,
  conversation: Doc<"conversations">
): Promise<Doc<"conversations">> {
  const tail = await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
    .order("desc")
    .take(30);
  const spoken = tail.filter(
    (message) =>
      (message.kind === "text" || message.kind === "rich") &&
      (message.role === "user" || message.role === "assistant")
  );
  const last = spoken[0];
  let unreadCount = 0;
  for (const message of spoken) {
    if (message.role !== "user") break;
    unreadCount += 1;
  }

  let sender: string | undefined;
  let from: Doc<"conversations">["lastMessageFrom"];
  if (last?.role === "user") from = "customer";
  else if (last?.sentByHuman) {
    from = "team";
    const member = last.teamMemberId ? await ctx.db.get("teamMembers", last.teamMemberId) : null;
    sender = member?.name;
  } else if (last?.agentId) {
    from = "agent";
    sender = (await ctx.db.get("agents", last.agentId))?.botName;
  } else if (last) {
    from = "system";
  }

  const contact = await ctx.db.get("contacts", conversation.contactId);
  const filled = {
    lastMessageRole:
      conversation.lastMessageRole ?? (last ? (last.role === "user" ? "user" : "assistant") : undefined),
    lastMessageFrom: from,
    lastMessageSender: sender,
    unreadCount,
    activeAgentId: conversation.activeAgentId ?? conversation.agentId,
    searchText: searchTextFor(contact, conversation.lastMessagePreview),
  } as const;
  const changed = (Object.keys(filled) as (keyof typeof filled)[]).some(
    (key) => conversation[key] !== filled[key]
  );
  if (changed) await ctx.db.patch(conversation._id, filled);
  return { ...conversation, ...filled };
}
