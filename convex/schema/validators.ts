import { v } from "convex/values";

export const kvPair = v.object({
  key: v.string(),
  value: v.string(),
});

export const toneConfig = v.object({
  traits: v.array(v.string()),
  avoid: v.array(v.string()),
  formality: v.union(
    v.literal("casual"),
    v.literal("neutral"),
    v.literal("formal")
  ),
  emoji: v.union(
    v.literal("none"),
    v.literal("sparing"),
    v.literal("expressive")
  ),
  responseLength: v.union(
    v.literal("short"),
    v.literal("medium"),
    v.literal("detailed")
  ),
  languages: v.array(v.string()),
  mirrorUserLanguage: v.boolean(),
  humanVoice: v.optional(v.boolean()),
});

export const requirementField = v.object({
  key: v.string(),
  label: v.string(),
  type: v.union(
    v.literal("text"),
    v.literal("number"),
    v.literal("select"),
    v.literal("boolean"),
    v.literal("date")
  ),
  required: v.boolean(),
  options: v.optional(v.array(v.string())),
  example: v.optional(v.string()),
});

export const toolParameter = v.object({
  name: v.string(),
  type: v.union(
    v.literal("string"),
    v.literal("number"),
    v.literal("boolean")
  ),
  description: v.string(),
  required: v.boolean(),
  enumValues: v.optional(v.array(v.string())),
});

export const catalogueKind = v.union(
  v.literal("product"),
  v.literal("service"),
  v.literal("brochure"),
  v.literal("other")
);

export const productFile = v.object({
  fileKey: v.string(),
  filename: v.string(),
  mimeType: v.optional(v.string()),
  size: v.optional(v.number()),
});

export const productImage = v.object({
  fileKey: v.optional(v.string()),
  storageId: v.optional(v.id("_storage")),
  externalUrl: v.optional(v.string()),
  alt: v.optional(v.string()),
});

export const messageCategory = v.union(
  v.literal("service"),
  v.literal("utility"),
  v.literal("marketing"),
  v.literal("authentication")
);

export const orderStatus = v.union(
  v.literal("new"),
  v.literal("quoted"),
  v.literal("confirmed"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("cancelled")
);

export const adReferral = v.object({
  sourceType: v.string(),
  sourceId: v.optional(v.string()),
  sourceUrl: v.optional(v.string()),
  headline: v.optional(v.string()),
  body: v.optional(v.string()),
  mediaType: v.optional(v.string()),
  mediaUrl: v.optional(v.string()),
  thumbnailUrl: v.optional(v.string()),
  imageKey: v.optional(v.string()),
  ctwaClid: v.optional(v.string()),
});

export const deliveryStatus = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("delivered"),
  v.literal("read"),
  v.literal("failed")
);

export const workspaceStage = v.union(
  v.literal("account_setup"),
  v.literal("development"),
  v.literal("testing"),
  v.literal("feedback"),
  v.literal("live"),
  v.literal("custom")
);

/** The areas of the admin console a platform role can open. */
export const adminScope = v.union(
  v.literal("overview"),
  v.literal("workspaces"),
  v.literal("activity"),
  v.literal("access"),
  v.literal("mcp"),
  v.literal("models"),
  v.literal("usage"),
  v.literal("plans"),
  v.literal("subscriptions"),
  v.literal("accounting"),
  v.literal("billing"),
  v.literal("users"),
  v.literal("notifications"),
  v.literal("support")
);

/** The areas of a workspace's dashboard a human agent's role opens. */
export const workspaceArea = v.union(
  v.literal("dashboard"),
  v.literal("genie"),
  v.literal("team"),
  v.literal("build"),
  v.literal("inbox"),
  v.literal("leads"),
  v.literal("marketing"),
  v.literal("social"),
  v.literal("notifications"),
  v.literal("integrations"),
  v.literal("billing_plan"),
  v.literal("billing_wallet"),
  v.literal("billing_usage")
);

export const areaLevel = v.union(v.literal("none"), v.literal("view"), v.literal("edit"));

export const billingTab = v.union(v.literal("plan"), v.literal("wallet"), v.literal("usage"));

export const planPayment = v.union(v.literal("wallet"), v.literal("razorpay"));

/** Which conversations a human agent's role shows them. */
export const chatScope = v.union(
  v.literal("all"),
  v.literal("assigned_unassigned"),
  v.literal("assigned")
);

// The retired stages stay readable until migrations:workspaceStages clears them.
export const storedWorkspaceStage = v.union(
  workspaceStage,
  v.literal("onboarding"),
  v.literal("setup_complete"),
  v.literal("handed_over")
);

export const widgetIntake = v.union(v.literal("chat"), v.literal("form"));

export const voicePosition = v.union(
  v.literal("top-left"),
  v.literal("top-center"),
  v.literal("top-right"),
  v.literal("bottom-left"),
  v.literal("bottom-center"),
  v.literal("bottom-right")
);

export const phoneLineSettings = v.object({
  number: v.string(),
  voiceId: v.optional(v.string()),
  greeting: v.optional(v.string()),
});

export const voiceOrbStyle = v.union(v.literal("orb"), v.literal("siri"), v.literal("aurora"));

export const voiceWidgetSettings = v.object({
  style: v.optional(voiceOrbStyle),
  voiceId: v.optional(v.string()),
  position: voicePosition,
  size: v.union(v.literal("small"), v.literal("medium"), v.literal("large")),
  colors: v.array(v.string()),
  captions: v.boolean(),
  greeting: v.optional(v.string()),
});

export const webWidgetIcon = v.union(
  v.literal("chat"),
  v.literal("chat-dots"),
  v.literal("sparkles"),
  v.literal("bot"),
  v.literal("headset"),
  v.literal("smile"),
  v.literal("help")
);

export const webWidgetAnimation = v.union(
  v.literal("none"),
  v.literal("pulse"),
  v.literal("bounce"),
  v.literal("wiggle"),
  v.literal("breathe")
);

export const webWidgetSettings = v.object({
  icon: webWidgetIcon,
  color: v.string(),
  position: v.union(v.literal("bottom-left"), v.literal("bottom-right")),
  size: v.union(v.literal("small"), v.literal("medium"), v.literal("large")),
  animation: webWidgetAnimation,
  label: v.optional(v.string()),
  teaser: v.optional(v.string()),
  autoOpenSeconds: v.optional(v.number()),
});

export const escalationDepartment = v.union(
  v.literal("sales"),
  v.literal("support"),
  v.literal("accounts"),
  v.literal("other")
);

export const channelType = v.union(
  v.literal("whatsapp"),
  v.literal("web"),
  v.literal("voice"),
  v.literal("phone"),
  v.literal("instagram"),
  v.literal("rcs"),
  v.literal("telegram"),
  v.literal("messenger")
);

export const broadcastCategory = v.union(
  v.literal("update"),
  v.literal("feature"),
  v.literal("offer"),
  v.literal("notice")
);

export const broadcastStatus = v.union(
  v.literal("draft"),
  v.literal("scheduled"),
  v.literal("sending"),
  v.literal("sent"),
  v.literal("cancelled"),
  v.literal("failed")
);

export const broadcastChannel = v.union(
  v.literal("push"),
  v.literal("email"),
  v.literal("sms")
);

export const broadcastChannels = v.object({
  push: v.boolean(),
  email: v.boolean(),
  sms: v.boolean(),
});

export const broadcastAudience = v.object({
  kind: v.union(
    v.literal("all"),
    v.literal("stages"),
    v.literal("plans"),
    v.literal("workspaces")
  ),
  stages: v.optional(v.array(workspaceStage)),
  planIds: v.optional(v.array(v.id("billingPlans"))),
  workspaceIds: v.optional(v.array(v.id("workspaces"))),
});

export const broadcastChannelStats = v.object({
  sent: v.number(),
  failed: v.number(),
  skipped: v.number(),
});

export const emailFormat = v.union(v.literal("text"), v.literal("html"));

export const mediaKind = v.union(
  v.literal("images"),
  v.literal("videos"),
  v.literal("documents"),
  v.literal("voice"),
  v.literal("catalogue")
);
