import { defineTable } from "convex/server";
import { v } from "convex/values";
import {
  adReferral,
  channelType,
  deliveryStatus,
  escalationDepartment,
  kvPair,
  phoneLineSettings,
  voiceWidgetSettings,
  webWidgetSettings,
  widgetIntake,
} from "./validators";

const channelCounts = v.object({
  whatsapp: v.optional(v.number()),
  instagram: v.optional(v.number()),
  messenger: v.optional(v.number()),
  rcs: v.optional(v.number()),
  telegram: v.optional(v.number()),
  web: v.optional(v.number()),
});

export const conversationsTables = {
  channels: defineTable({
    workspaceId: v.id("workspaces"),
    agentId: v.id("agents"),
    humanOnly: v.optional(v.boolean()),
    type: channelType,
    name: v.string(),
    channelKey: v.string(),
    externalId: v.optional(v.string()),
    pictureKey: v.optional(v.string()),
    intake: v.optional(widgetIntake),
    voiceWidget: v.optional(voiceWidgetSettings),
    webWidget: v.optional(webWidgetSettings),
    phoneLine: v.optional(phoneLineSettings),
    whatsapp: v.optional(
      v.object({
        apiBaseUrl: v.string(),
        apiVersion: v.string(),
        phoneNumberId: v.string(),
        wabaId: v.optional(v.string()),
        businessId: v.optional(v.string()),
        displayPhoneNumber: v.optional(v.string()),
        accessToken: v.string(),
      })
    ),
    instagram: v.optional(
      v.object({
        userId: v.string(),
        username: v.string(),
        name: v.optional(v.string()),
        profilePictureUrl: v.optional(v.string()),
        accessToken: v.string(),
        tokenExpiresAt: v.number(),
        permissions: v.optional(v.array(v.string())),
      })
    ),
    messenger: v.optional(
      v.object({
        pageId: v.string(),
        pageName: v.string(),
        userId: v.optional(v.string()),
        pictureUrl: v.optional(v.string()),
        accessToken: v.string(),
        permissions: v.optional(v.array(v.string())),
      })
    ),
    rcs: v.optional(
      v.object({
        apiBaseUrl: v.string(),
        accessToken: v.string(),
        displayPhoneNumber: v.optional(v.string()),
      })
    ),
    telegram: v.optional(
      v.object({
        botToken: v.string(),
        secretToken: v.string(),
        botId: v.optional(v.string()),
        botUsername: v.optional(v.string()),
      })
    ),
    status: v.union(
      v.literal("active"),
      v.literal("paused"),
      v.literal("error")
    ),
    lastInboundAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_agent", ["agentId"])
    .index("by_channelKey", ["channelKey"])
    .index("by_externalId", ["externalId"])
    .index("by_type", ["type"]),

  instagramOAuthStates: defineTable({
    state: v.string(),
    workspaceId: v.id("workspaces"),
    agentId: v.id("agents"),
    name: v.string(),
    returnTo: v.string(),
    createdAt: v.number(),
  }).index("by_state", ["state"]),

  messengerOAuthStates: defineTable({
    state: v.string(),
    workspaceId: v.id("workspaces"),
    agentId: v.id("agents"),
    name: v.string(),
    returnTo: v.string(),
    userId: v.optional(v.string()),
    pages: v.optional(
      v.array(
        v.object({
          id: v.string(),
          name: v.string(),
          pictureUrl: v.optional(v.string()),
          accessToken: v.string(),
        })
      )
    ),
    permissions: v.optional(v.array(v.string())),
    createdAt: v.number(),
  }).index("by_state", ["state"]),

  instagramEvents: defineTable({
    mid: v.string(),
    createdAt: v.number(),
  })
    .index("by_mid", ["mid"])
    .index("by_createdAt", ["createdAt"]),

  contacts: defineTable({
    workspaceId: v.id("workspaces"),
    externalId: v.string(),
    channelType,
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    company: v.optional(v.string()),
    remark: v.optional(v.string()),
    birthday: v.optional(v.string()),
    attributes: v.array(kvPair),
    source: v.optional(
      v.union(
        v.literal("whatsapp"),
        v.literal("web"),
        v.literal("instagram"),
        v.literal("rcs"),
        v.literal("telegram"),
        v.literal("messenger"),
        v.literal("manual"),
        v.literal("import")
      )
    ),
    category: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    /** Brought in for marketing and not yet heard from: kept off the Contacts page until they write in. */
    audienceOnly: v.optional(v.boolean()),
    optedOutAt: v.optional(v.number()),
    optOutReason: v.optional(
      v.union(v.literal("keyword"), v.literal("manual"), v.literal("import"))
    ),
    lastSeenAt: v.number(),
    lastInboundAt: v.optional(v.number()),
    lastReadAt: v.optional(v.number()),
    lastRepliedAt: v.optional(v.number()),
    lastOrderAt: v.optional(v.number()),
    readHours: v.optional(v.array(v.number())),
    bestHour: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_workspace_external", ["workspaceId", "externalId"])
    .index("by_workspace_and_birthday", ["workspaceId", "birthday"])
    .index("by_workspace_and_category", ["workspaceId", "category"])
    .index("by_workspace_and_bestHour", ["workspaceId", "bestHour"])
    .index("by_workspace_and_audienceOnly", ["workspaceId", "audienceOnly"]),

  conversations: defineTable({
    workspaceId: v.id("workspaces"),
    agentId: v.id("agents"),
    activeAgentId: v.optional(v.id("agents")),
    handoffCount: v.optional(v.number()),
    contactId: v.id("contacts"),
    humanHandling: v.optional(v.boolean()),
    humanHandlingAt: v.optional(v.number()),
    humanHandlingUntil: v.optional(v.number()),
    heldForTeam: v.optional(v.boolean()),
    channelId: v.optional(v.id("channels")),
    channelType,
    status: v.union(
      v.literal("open"),
      v.literal("escalated"),
      v.literal("closed")
    ),
    messageCount: v.number(),
    aiReplyCount: v.optional(v.number()),
    messageLimitReachedAt: v.optional(v.number()),
    limitSessionStartedAt: v.optional(v.number()),
    limitSessionStartCount: v.optional(v.number()),
    markedBot: v.optional(v.boolean()),
    markedBotAt: v.optional(v.number()),
    repeatText: v.optional(v.string()),
    repeatCount: v.optional(v.number()),
    lastMessageAt: v.number(),
    lastMessagePreview: v.optional(v.string()),
    lastMessageRole: v.optional(
      v.union(v.literal("user"), v.literal("assistant"))
    ),
    lastMessageFrom: v.optional(
      v.union(
        v.literal("customer"),
        v.literal("agent"),
        v.literal("team"),
        v.literal("system")
      )
    ),
    lastMessageSender: v.optional(v.string()),
    lastMessageDelivery: v.optional(deliveryStatus),
    unreadCount: v.optional(v.number()),
    searchText: v.optional(v.string()),
    leadStageId: v.optional(v.id("leadStages")),
    leadStageNote: v.optional(v.string()),
    leadStagePinned: v.optional(v.boolean()),
    leadTagIds: v.optional(v.array(v.id("leadTags"))),
    leadTagsPinned: v.optional(v.boolean()),
    reviewedAt: v.optional(v.number()),
    reviewDueAt: v.optional(v.number()),
    awaitingAt: v.optional(v.number()),
    followUpCount: v.optional(v.number()),
    lastFollowUpAt: v.optional(v.number()),
    marketingOnly: v.optional(v.boolean()),
    intakeAt: v.optional(v.number()),
    assignedMemberId: v.optional(v.id("teamMembers")),
    assignedAt: v.optional(v.number()),
    assignedByMemberId: v.optional(v.id("teamMembers")),
    repliedMemberIds: v.optional(v.array(v.id("teamMembers"))),
    escalationDepartment: v.optional(escalationDepartment),
    escalatedAt: v.optional(v.number()),
    firstTeamReplyAt: v.optional(v.number()),
    closedAt: v.optional(v.number()),
    closedByMemberId: v.optional(v.id("teamMembers")),
    importedAt: v.optional(v.number()),
    adSource: v.optional(v.object({ ...adReferral.fields, at: v.number() })),
    createdAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_agent", ["agentId"])
    .index("by_contact_agent", ["contactId", "agentId"])
    .index("by_workspace_status", ["workspaceId", "status"])
    .index("by_workspace_lastMessageAt", ["workspaceId", "lastMessageAt"])
    .index("by_workspace_status_lastMessageAt", ["workspaceId", "status", "lastMessageAt"])
    .index("by_workspace_role_lastMessageAt", ["workspaceId", "lastMessageRole", "lastMessageAt"])
    .index("by_workspace_stage", ["workspaceId", "leadStageId"])
    .index("by_workspace_stage_lastMessageAt", ["workspaceId", "leadStageId", "lastMessageAt"])
    .index("by_humanHandlingAt", ["humanHandlingAt"])
    .index("by_humanHandlingUntil", ["humanHandlingUntil"])
    .index("by_reviewDueAt", ["reviewDueAt"])
    .index("by_workspace_marketingOnly_lastMessageAt", ["workspaceId", "marketingOnly", "lastMessageAt"])
    .index("by_workspace_status_marketingOnly_lastMessageAt", [
      "workspaceId",
      "status",
      "marketingOnly",
      "lastMessageAt",
    ])
    .index("by_workspace_awaitingAt", ["workspaceId", "awaitingAt"])
    .index("by_workspace_marketingOnly_channelType_lastMessageAt", [
      "workspaceId",
      "marketingOnly",
      "channelType",
      "lastMessageAt",
    ])
    .index("by_workspace_assignedMemberId_lastMessageAt", [
      "workspaceId",
      "assignedMemberId",
      "lastMessageAt",
    ])
    .index("by_workspace_and_escalatedAt", ["workspaceId", "escalatedAt"])
    .index("by_workspace_and_closedAt", ["workspaceId", "closedAt"])
    .searchIndex("search_inbox", {
      searchField: "searchText",
      filterFields: ["workspaceId", "status", "channelType", "channelId"],
    }),

  inboxCounts: defineTable({
    workspaceId: v.id("workspaces"),
    total: v.number(),
    open: v.number(),
    escalated: v.number(),
    closed: v.number(),
    unread: v.number(),
    escalatedUnread: v.number(),
    team: v.number(),
    bots: v.number(),
  }).index("by_workspace", ["workspaceId"]),

  inboxAssigneeCounts: defineTable({
    workspaceId: v.id("workspaces"),
    memberId: v.optional(v.id("teamMembers")),
    total: v.number(),
    open: v.number(),
    escalated: v.number(),
    closed: v.number(),
    unread: v.number(),
    escalatedUnread: v.number(),
    team: v.number(),
    bots: v.number(),
  }).index("by_workspace_member", ["workspaceId", "memberId"]),

  inboxTabs: defineTable({
    workspaceId: v.id("workspaces"),
    owner: v.string(),
    name: v.string(),
    filters: v.object({
      status: v.optional(v.string()),
      agent: v.optional(v.string()),
      channel: v.optional(v.string()),
      assignee: v.optional(v.string()),
      stage: v.optional(v.string()),
      tag: v.optional(v.string()),
      activity: v.optional(v.string()),
      bots: v.optional(v.string()),
    }),
  }).index("by_workspace_owner", ["workspaceId", "owner"]),

  dailyStats: defineTable({
    workspaceId: v.id("workspaces"),
    day: v.string(),
    messages: v.number(),
    latencyTotalMs: v.number(),
    latencyCount: v.number(),
    conversations: v.optional(v.number()),
    escalated: v.optional(v.number()),
    channels: v.optional(channelCounts),
  }).index("by_workspace_day", ["workspaceId", "day"]),

  teamDailyStats: defineTable({
    workspaceId: v.id("workspaces"),
    day: v.string(),
    memberId: v.optional(v.id("teamMembers")),
    started: v.optional(v.number()),
    teamReplied: v.optional(v.number()),
    waiting: v.optional(v.number()),
    aiSolved: v.optional(v.record(v.string(), v.number())),
    escalated: v.optional(v.number()),
    escalationUnassigned: v.optional(v.number()),
    escalationAssigned: v.optional(v.number()),
    escalationResolved: v.optional(v.number()),
    escalationReturned: v.optional(v.number()),
    assigned: v.optional(v.number()),
    assignedClosed: v.optional(v.number()),
    resolved: v.optional(v.number()),
    responseMsTotal: v.optional(v.number()),
    responseCount: v.optional(v.number()),
  })
    .index("by_workspace_and_day", ["workspaceId", "day"])
    .index("by_workspace_and_day_and_memberId", ["workspaceId", "day", "memberId"]),

  conversationTotals: defineTable({
    workspaceId: v.id("workspaces"),
    conversations: v.number(),
    resolved: v.number(),
    channels: channelCounts,
  }).index("by_workspace", ["workspaceId"]),

  messages: defineTable({
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    role: v.union(
      v.literal("user"),
      v.literal("assistant"),
      v.literal("system")
    ),
    kind: v.union(
      v.literal("text"),
      v.literal("tool"),
      v.literal("note"),
      v.literal("error"),
      v.literal("handoff"),
      v.literal("rich")
    ),
    text: v.optional(v.string()),
    payload: v.optional(v.string()),
    agentId: v.optional(v.id("agents")),
    sentByHuman: v.optional(v.boolean()),
    teamMemberId: v.optional(v.id("teamMembers")),
    toolName: v.optional(v.string()),
    toolInput: v.optional(v.string()),
    toolOutput: v.optional(v.string()),
    toolOk: v.optional(v.boolean()),
    latencyMs: v.optional(v.number()),
    delivery: v.optional(deliveryStatus),
    deliveryError: v.optional(v.string()),
    deliveryAt: v.optional(v.number()),
    replyTo: v.optional(
      v.object({
        messageId: v.optional(v.id("messages")),
        text: v.string(),
        fromCustomer: v.boolean(),
      })
    ),
    reaction: v.optional(v.string()),
    teamReaction: v.optional(v.string()),
    referral: v.optional(adReferral),
    knowledgeSourceIds: v.optional(v.array(v.id("knowledgeSources"))),
    // Ids only last until the source is re-embedded; a wrong answer copies the text.
    knowledgeChunkIds: v.optional(v.array(v.id("knowledgeChunks"))),
    review: v.optional(v.union(v.literal("wrong"), v.literal("corrected"))),
    knowledgeGapId: v.optional(v.id("knowledgeGaps")),
    audioKey: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_workspace", ["workspaceId"]),

  replyDrafts: defineTable({
    conversationId: v.id("conversations"),
    agentId: v.id("agents"),
    text: v.string(),
    updatedAt: v.number(),
  }).index("by_conversation", ["conversationId"]),

  phoneCalls: defineTable({
    workspaceId: v.id("workspaces"),
    channelId: v.id("channels"),
    callUuid: v.string(),
    caller: v.string(),
    status: v.union(
      v.literal("listening"),
      v.literal("thinking"),
      v.literal("ready"),
      v.literal("silent"),
      v.literal("failed"),
      v.literal("ended")
    ),
    replyUrl: v.optional(v.string()),
    silences: v.number(),
    turns: v.number(),
    thinkingSince: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_callUuid", ["callUuid"]),

  crmImports: defineTable({
    workspaceId: v.id("workspaces"),
    channelId: v.id("channels"),
    baseUrl: v.string(),
    crmChannelId: v.optional(v.string()),
    apiKey: v.optional(v.string()),
    status: v.union(
      v.literal("running"),
      v.literal("done"),
      v.literal("failed"),
      v.literal("cancelled")
    ),
    page: v.number(),
    lastFirstChatId: v.optional(v.string()),
    chats: v.number(),
    messages: v.number(),
    skipped: v.number(),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_workspace", ["workspaceId"]),

  crmImportedChats: defineTable({
    workspaceId: v.id("workspaces"),
    chatId: v.string(),
    conversationId: v.id("conversations"),
    lastMessageAt: v.number(),
  }).index("by_workspace_chat", ["workspaceId", "chatId"]),

  whatsappImageBursts: defineTable({
    channelId: v.id("channels"),
    from: v.string(),
    wamid: v.string(),
  }).index("by_channel_from", ["channelId", "from"]),

  whatsappMessageIds: defineTable({
    workspaceId: v.id("workspaces"),
    conversationId: v.id("conversations"),
    messageId: v.id("messages"),
    wamid: v.string(),
    createdAt: v.number(),
  })
    .index("by_wamid", ["wamid"])
    .index("by_messageId", ["messageId"]),

  leadStages: defineTable({
    workspaceId: v.id("workspaces"),
    name: v.string(),
    description: v.string(),
    position: v.number(),
    outcome: v.union(
      v.literal("open"),
      v.literal("won"),
      v.literal("lost")
    ),
    leadCount: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_workspace", ["workspaceId"]),

  leadTags: defineTable({
    workspaceId: v.id("workspaces"),
    name: v.string(),
    color: v.string(),
    description: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_workspace", ["workspaceId"]),
};
