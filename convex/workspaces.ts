import { ConvexError, v } from "convex/values";
import {
  query,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { mutation } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { WithoutSystemFields } from "convex/server";
import { kvPair, workspaceStage } from "./schema";
import { slugify, randomKey, clampPause } from "./lib/shared";
import {
  AuthError,
  type Principal,
  requireModify,
  requireScopedWorkspace,
  requireSignedIn,
  requireStaff,
  requireWorkspace,
} from "./lib/auth";
import { logoSrcFor } from "./lib/branding";
import { deleteFile, fileUrl, requireOwnKey, uploadUrlFor } from "./lib/files";
import { orderRecords, statusForStage } from "./lib/ordersBook";
import { grantWelcomeBonus } from "./lib/wallet";
import { isIndian } from "./lib/currency";
import { ensureOwnerMember } from "./team";
import {
  isValidCurrency,
  isValidLocale,
  isValidTimezone,
} from "./lib/regional";
import { deleteMessage } from "./lib/delivery";

const workspaceFields = {
  name: v.string(),
  ownerName: v.optional(v.string()),
  tagline: v.optional(v.string()),
  description: v.optional(v.string()),
  industry: v.optional(v.string()),
  website: v.optional(v.string()),
  supportEmail: v.optional(v.string()),
  supportPhone: v.optional(v.string()),
  address: v.optional(v.string()),
  locale: v.optional(v.string()),
  timezone: v.optional(v.string()),
  currency: v.optional(v.string()),
  theme: v.optional(v.string()),
  webhookUrl: v.optional(v.string()),
  maxMessagesPerConversation: v.optional(v.number()),
  quietOnClosing: v.optional(v.boolean()),
  holdEscalated: v.optional(v.boolean()),
  holdEscalatedMinutes: v.optional(v.number()),
  facts: v.optional(v.array(kvPair)),
};

/**
 * Tidies and checks the three regional fields, leaving absent ones absent.
 *
 * Checked here rather than trusted to the pickers because the MCP connector
 * writes these too, and a bad value fails quietly far from where it was
 * typed: an unknown timezone sends every scheduled greeting at UTC, and an
 * unknown currency code throws the first time a price is formatted.
 */
function regional(args: {
  locale?: string;
  timezone?: string;
  currency?: string;
}): { locale?: string; timezone?: string; currency?: string } {
  const locale = args.locale?.trim();
  const timezone = args.timezone?.trim();
  const currency = args.currency?.trim().toUpperCase();
  if (locale !== undefined && !isValidLocale(locale)) {
    throw new ConvexError(`"${locale}" is not a locale — try one like en-GB or sw-TZ.`);
  }
  if (timezone !== undefined && !isValidTimezone(timezone)) {
    throw new ConvexError(
      `"${timezone}" is not a timezone — try one like Africa/Dar_es_Salaam.`
    );
  }
  if (currency !== undefined && !isValidCurrency(currency)) {
    throw new ConvexError(`"${currency}" is not a currency code — try one like TZS.`);
  }
  return { locale, timezone, currency };
}

async function uniqueSlug(ctx: MutationCtx, desired: string): Promise<string> {
  const base = slugify(desired) || `workspace-${randomKey(6)}`;
  let candidate = base;
  for (let attempt = 0; attempt < 20; attempt++) {
    const clash = await ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", candidate))
      .unique();
    if (!clash) return candidate;
    candidate = `${base}-${attempt + 2}`;
  }
  return `${base}-${randomKey(6)}`;
}

type Defaulted = "locale" | "timezone" | "currency" | "facts";
type NewWorkspace = Omit<
  WithoutSystemFields<Doc<"workspaces">>,
  Defaulted | "slug" | "webhookSecret" | "status" | "createdAt" | "updatedAt"
> &
  Partial<Pick<Doc<"workspaces">, Defaulted>>;

/** A new workspace with its trial, welcome bonus and owner on the roster. */
export async function insertWorkspace(
  ctx: MutationCtx,
  fields: NewWorkspace
): Promise<{ workspaceId: Id<"workspaces">; slug: string }> {
  const now = Date.now();
  const slug = await uniqueSlug(ctx, fields.name);
  const workspaceId = await ctx.db.insert("workspaces", {
    ...fields,
    name: fields.name.trim(),
    slug,
    locale: fields.locale || "en-GB",
    timezone: fields.timezone || "Europe/London",
    currency: fields.currency || "GBP",
    webhookSecret: randomKey(32),
    facts: fields.facts ?? [],
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  await grantWelcomeBonus(ctx, workspaceId);
  const workspace = await ctx.db.get("workspaces", workspaceId);
  if (workspace) await ensureOwnerMember(ctx, workspace);
  return { workspaceId, slug };
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const principal = await requireStaff(ctx);
    const all = await ctx.db.query("workspaces").collect();
    const allowed = principal.workspaceIds;
    const workspaces = (
      allowed ? all.filter((workspace) => allowed.includes(workspace._id)) : all
    ).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const staff = (await ctx.db.query("admins").collect()).filter(
      (admin) => admin.role === "member"
    );
    return await Promise.all(
      workspaces.map(async (workspace) => {
        const [channels, companyLogin, memberLogins] = await Promise.all([
          ctx.db
            .query("channels")
            .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
            .collect(),
          ctx.db
            .query("workspaceCredentials")
            .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
            .unique(),
          ctx.db
            .query("memberCredentials")
            .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
            .collect(),
        ]);
        const logins = [companyLogin, ...memberLogins]
          .map((login) => login?.lastLoginAt ?? 0)
          .filter((time) => time > 0);
        return {
          ...workspace,
          logoSrc: await logoSrcFor(ctx, workspace),
          managers: staff
            .filter((admin) => admin.workspaceIds?.includes(workspace._id))
            .map((admin) => ({
              _id: admin._id,
              name: admin.name?.trim() || admin.email,
            })),
          lastLoginAt: logins.length ? Math.max(...logins) : null,
          channels: channels.map((channel) => ({
            _id: channel._id,
            type: channel.type,
            name: channel.name,
            status: channel.status,
            channelKey: channel.channelKey,
            phone: (
              channel.whatsapp?.displayPhoneNumber ??
              channel.rcs?.displayPhoneNumber ??
              ""
            ).replace(/[^0-9]/g, ""),
            instagramUsername: channel.instagram?.username ?? null,
            telegramUsername: channel.telegram?.botUsername ?? null,
            messengerPageId: channel.messenger?.pageId ?? null,
          })),
        };
      })
    );
  },
});

export const names = query({
  args: {},
  handler: async (ctx) => {
    const principal = await requireStaff(ctx);
    const all = await ctx.db.query("workspaces").collect();
    const allowed = principal.workspaceIds;
    const workspaces = (
      allowed ? all.filter((workspace) => allowed.includes(workspace._id)) : all
    ).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    return await Promise.all(
      workspaces.map(async (workspace) => ({
        _id: workspace._id,
        name: workspace.name,
        slug: workspace.slug,
        status: workspace.status,
        logoSrc: await logoSrcFor(ctx, workspace),
      }))
    );
  },
});

export const getBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const workspace = await ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .unique();
    if (!workspace) return null;
    // Resolve first, then check — a company must not be able to probe for
    // other workspaces by slug.
    await requireWorkspace(ctx, workspace._id);
    // The logo resolved alongside, so every page under the workspace can draw
    // it from context without a query of its own.
    return { ...workspace, logoSrc: await logoSrcFor(ctx, workspace) };
  },
});

export const get = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    return await ctx.db.get("workspaces", args.workspaceId);
  },
});

// Counts for the workspace overview cards.
export const summary = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const ws = args.workspaceId;
    const [agents, sources, channels, products, orders, conversations, tools, contacts] =
      await Promise.all([
        ctx.db.query("agents").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect(),
        ctx.db.query("knowledgeSources").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect(),
        ctx.db.query("channels").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect(),
        ctx.db.query("products").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect(),
        // The Orders record book — see convex/lib/ordersBook.ts.
        orderRecords(ctx, ws, 5000),
        ctx.db.query("conversations").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect(),
        ctx.db.query("tools").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect(),
        ctx.db
          .query("contacts")
          .withIndex("by_workspace_and_audienceOnly", (q) => q.eq("workspaceId", ws).eq("audienceOnly", undefined))
          .collect(),
      ]);

    return {
      agents: agents.length,
      activeAgents: agents.filter((a) => a.status === "active").length,
      knowledgeSources: sources.length,
      knowledgeChunks: sources.reduce((sum, s) => sum + s.chunkCount, 0),
      channels: channels.length,
      liveChannels: channels.filter((c) => c.status === "active").length,
      products: products.filter((p) => p.status === "active").length,
      orders: orders.length,
      newOrders: orders.filter((o) => statusForStage(o.stage) === "new").length,
      conversations: conversations.length,
      escalated: conversations.filter((c) => c.status === "escalated").length,
      tools: tools.length,
      enabledTools: tools.filter((t) => t.status === "enabled").length,
      contacts: contacts.length,
    };
  },
});

/** Making or deleting workspaces, which only a role over all of them may do. */
async function requireEveryWorkspace(ctx: MutationCtx) {
  const principal = await requireModify(ctx, "workspaces");
  if (principal.workspaceIds) {
    throw new AuthError("Your role covers only the workspaces assigned to you.");
  }
  return principal;
}

async function platformTeam(ctx: QueryCtx | MutationCtx) {
  return (await ctx.db.query("admins").collect()).filter((admin) => admin.role === "member");
}

/**
 * Makes exactly these team members the workspace's RMs. A caller whose role
 * covers only assigned workspaces stays on, or they would lose it on saving.
 */
async function assignManagers(
  ctx: MutationCtx,
  principal: Extract<Principal, { role: "admin" }>,
  workspaceId: Id<"workspaces">,
  managerIds: Id<"admins">[]
) {
  const wanted = new Set(managerIds);
  if (principal.workspaceIds) wanted.add(principal.adminId);
  const team = await platformTeam(ctx);
  if ([...wanted].some((id) => !team.some((admin) => admin._id === id))) {
    throw new ConvexError("One of the selected RMs is no longer on the team.");
  }
  for (const admin of team) {
    const assigned = admin.workspaceIds ?? [];
    const has = assigned.includes(workspaceId);
    if (wanted.has(admin._id) === has) continue;
    await ctx.db.patch("admins", admin._id, {
      workspaceIds: has
        ? assigned.filter((id) => id !== workspaceId)
        : [...assigned, workspaceId],
    });
  }
}

export const managerOptions = query({
  args: {},
  handler: async (ctx) => {
    const principal = await requireModify(ctx, "workspaces");
    return (await platformTeam(ctx))
      .map((admin) => ({
        _id: admin._id,
        name: admin.name?.trim() || admin.email,
        self: admin._id === principal.adminId,
        locked: admin._id === principal.adminId && principal.workspaceIds !== null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  },
});

export const setManagers = mutation({
  args: { workspaceId: v.id("workspaces"), managerIds: v.array(v.id("admins")) },
  handler: async (ctx, args) => {
    const principal = await requireScopedWorkspace(
      ctx,
      "workspaces",
      args.workspaceId,
      "modify"
    );
    if (!(await ctx.db.get("workspaces", args.workspaceId))) {
      throw new ConvexError("Workspace not found.");
    }
    await assignManagers(ctx, principal, args.workspaceId, args.managerIds);
    return null;
  },
});

export const create = mutation({
  args: workspaceFields,
  handler: async (ctx, args) => {
    const principal = await requireModify(ctx, "workspaces");
    const checked = regional(args);
    const created = await insertWorkspace(ctx, {
      name: args.name,
      ownerName: args.ownerName?.trim() || undefined,
      tagline: args.tagline,
      description: args.description,
      industry: args.industry,
      website: args.website,
      supportEmail: args.supportEmail,
      supportPhone: args.supportPhone,
      address: args.address,
      locale: checked.locale,
      timezone: checked.timezone,
      currency: checked.currency,
      theme: args.theme,
      webhookUrl: args.webhookUrl,
      facts: args.facts,
    });
    const creator = await ctx.db.get("admins", principal.adminId);
    if (creator?.role === "member") {
      await ctx.db.patch("admins", creator._id, {
        workspaceIds: [...(creator.workspaceIds ?? []), created.workspaceId],
      });
    }
    return created;
  },
});

export const update = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    ...workspaceFields,
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const { workspaceId, ...rest } = args;
    const existing = await ctx.db.get("workspaces", workspaceId);
    if (!existing) throw new ConvexError("Workspace not found");

    // Only what changed is checked. The company page sends every field on
    // every save, and a workspace set up with a hand-typed "en_GB" must still
    // be able to save its tagline — the picker shows the old value, and the
    // check applies the moment someone picks a new one.
    const changed = (key: "locale" | "timezone" | "currency") =>
      rest[key] !== undefined && rest[key] !== existing[key]
        ? rest[key]
        : undefined;
    const checked = regional({
      locale: changed("locale"),
      timezone: changed("timezone"),
      currency: changed("currency"),
    });

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    for (const [key, value] of Object.entries(rest)) {
      if (value !== undefined && !(key in checked)) patch[key] = value;
    }
    for (const [key, value] of Object.entries(checked)) {
      if (value !== undefined) patch[key] = value;
    }
    // An omitted field means "leave it alone", so there is no way to clear one
    // by omission. `theme: ""` is how the picker says "back to the default",
    // and that has to become an actual unset or the choice is one-way. The
    // owner's name is the same: clearing the box has to fall the greeting back
    // to the company name rather than store a blank.
    if (rest.theme === "") patch.theme = undefined;
    if (rest.ownerName !== undefined) {
      patch.ownerName = rest.ownerName.trim() || undefined;
    }
    if (rest.maxMessagesPerConversation !== undefined) {
      const limit = rest.maxMessagesPerConversation;
      if (!Number.isInteger(limit) || limit < 0) {
        throw new ConvexError("The message limit must be a whole number, or 0 for no limit");
      }
      patch.maxMessagesPerConversation = limit;
    }
    if (rest.holdEscalatedMinutes !== undefined) {
      patch.holdEscalatedMinutes = clampPause(rest.holdEscalatedMinutes);
    }
    await ctx.db.patch(workspaceId, patch);
    return { success: true };
  },
});

export const generateLogoUploadUrl = mutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    return await uploadUrlFor("logos", args.workspaceId);
  },
});

export const ownFileUrl = query({
  args: { workspaceId: v.id("workspaces"), key: v.string() },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    if (args.key.split("/")[1] !== args.workspaceId) {
      throw new ConvexError("That file belongs to another workspace.");
    }
    return fileUrl(args.key);
  },
});

/**
 * Set the company logo — an uploaded file, or a link to one hosted elsewhere.
 *
 * Exactly one of the two. The previous upload is deleted when it is replaced
 * or the logo moves to a link, so re-uploading a logo does not leave the old
 * file in storage forever.
 */
export const setLogo = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    key: v.optional(v.string()),
    url: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const workspace = await ctx.db.get("workspaces", args.workspaceId);
    if (!workspace) throw new ConvexError("Workspace not found");

    const url = args.url?.trim() || undefined;
    if (!args.key && !url) throw new ConvexError("Upload a logo or paste a link.");
    requireOwnKey(args.key, "logos", args.workspaceId);
    if (!args.key && url && !/^https:\/\//i.test(url)) {
      // The web chat embeds on customers' https sites, where an http image is
      // blocked as mixed content — so a link that would not show is refused.
      throw new ConvexError("The logo link has to start with https://.");
    }

    await deleteFile(
      ctx,
      workspace.logoKey !== args.key ? workspace.logoKey : undefined,
      workspace.logoStorageId
    );
    await ctx.db.patch("workspaces", args.workspaceId, {
      logoKey: args.key,
      logoStorageId: undefined,
      logoUrl: args.key ? undefined : url,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});

/** Back to the Magic Agent mark. */
export const clearLogo = mutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const workspace = await ctx.db.get("workspaces", args.workspaceId);
    if (!workspace) throw new ConvexError("Workspace not found");
    await deleteFile(ctx, workspace.logoKey, workspace.logoStorageId);
    await ctx.db.patch("workspaces", args.workspaceId, {
      logoKey: undefined,
      logoStorageId: undefined,
      logoUrl: undefined,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});

export const rotateWebhookSecret = mutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const secret = randomKey(32);
    await ctx.db.patch(args.workspaceId, {
      webhookSecret: secret,
      updatedAt: Date.now(),
    });
    return { secret };
  },
});

export const setStatus = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    status: v.union(v.literal("active"), v.literal("archived")),
  },
  handler: async (ctx, args) => {
    await requireScopedWorkspace(ctx, "workspaces", args.workspaceId, "modify");
    await ctx.db.patch(args.workspaceId, {
      status: args.status,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});

export const setStage = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    stage: workspaceStage,
    label: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireScopedWorkspace(ctx, "workspaces", args.workspaceId, "modify");
    const label = args.label?.trim();
    if (args.stage === "custom" && !label) {
      throw new ConvexError("Name the custom stage");
    }
    if (label && label.length > 40) {
      throw new ConvexError("Keep the stage name under 40 characters");
    }
    await ctx.db.patch(args.workspaceId, {
      stage: args.stage,
      stageLabel: args.stage === "custom" ? label : undefined,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});

// Hard delete, cascading through every table that references the workspace.
export const remove = mutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireEveryWorkspace(ctx);
    await deleteWorkspace(ctx, args.workspaceId);
    return { success: true };
  },
});

async function deleteWorkspace(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  const conversations = await ctx.db
    .query("conversations")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();

  for (const conversation of conversations) {
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversation._id)
      )
      .collect();
    for (const message of messages) await deleteMessage(ctx, message);
    await ctx.db.delete(conversation._id);
  }

  const sources = await ctx.db
    .query("knowledgeSources")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const source of sources) {
    const chunks = await ctx.db
      .query("knowledgeChunks")
      .withIndex("by_source", (q) => q.eq("sourceId", source._id))
      .collect();
    for (const chunk of chunks) await ctx.db.delete(chunk._id);
    await deleteFile(ctx, source.fileKey, source.storageId);
    await ctx.db.delete(source._id);
  }

  // Uploaded product images live in storage, not in the row, so the bulk
  // table sweep below would leave the files behind.
  const products = await ctx.db
    .query("products")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const product of products) {
    for (const image of product.images ?? []) {
      await deleteFile(ctx, image.fileKey, image.storageId);
    }
  }

  const tables = [
    "agents",
    "agentStats",
    "conversationTotals",
    "channels",
    "products",
    "orders",
    "tools",
    "contacts",
    "webhookEvents",
    "pushInbox",
    "knowledgeGaps",
    "mediaFiles",
    "storageUsage",
  ] as const;

  for (const table of tables) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
  }

  const counts = await ctx.db
    .query("inboxCounts")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (counts) await ctx.db.delete(counts._id);

  const days = await ctx.db
    .query("dailyStats")
    .withIndex("by_workspace_day", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of days) await ctx.db.delete(row._id);

  // The account's own rate card goes; its billing ledger stays. What a
  // company was charged is a record the platform still has to answer for
  // after the company is gone — the admin billing page reports it as a
  // deleted workspace, the way the usage page does for model spend.
  const rateCard = await ctx.db
    .query("billingRates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .first();
  if (rateCard) await ctx.db.delete(rateCard._id);
  const markups = await ctx.db
    .query("billingMarkups")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .first();
  if (markups) await ctx.db.delete(markups._id);

  const workspace = await ctx.db.get("workspaces", workspaceId);
  if (workspace) {
    await deleteFile(ctx, workspace.logoKey, workspace.logoStorageId);
  }

  for (const user of await ctx.db.query("users").collect()) {
    if (!user.workspaceIds.includes(workspaceId)) continue;
    await ctx.db.patch("users", user._id, {
      workspaceIds: user.workspaceIds.filter((id) => id !== workspaceId),
    });
  }
  for (const admin of await ctx.db.query("admins").collect()) {
    if (!admin.workspaceIds?.includes(workspaceId)) continue;
    await ctx.db.patch("admins", admin._id, {
      workspaceIds: admin.workspaceIds.filter((id) => id !== workspaceId),
    });
  }

  await ctx.db.delete(workspaceId);
}

/**
 * Delete a website's workspace when its owner deletes the website on
 * Magicwebs. Called by Magicwebs as the user, so it only reaches a workspace
 * Magicwebs made that is on the caller's own list. A workspace already gone
 * is not an error: the website is being deleted either way.
 */
export const removeForUser = mutation({
  args: { workspaceSlug: v.string() },
  handler: async (ctx, args) => {
    const principal = await requireSignedIn(ctx);
    if (principal.role !== "user") {
      throw new ConvexError("Only a personal account can delete a workspace this way.");
    }
    const workspace = await ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", args.workspaceSlug))
      .unique();
    if (!workspace) return { deleted: false };
    if (!principal.workspaceIds.includes(workspace._id)) {
      throw new AuthError("You do not have access to this workspace.");
    }
    if (workspace.source !== "magicwebs") {
      throw new ConvexError("Only a workspace made for a Magicwebs website can be deleted from Magicwebs.");
    }
    await deleteWorkspace(ctx, workspace._id);
    const user = await ctx.db.get("users", principal.userId);
    if (user) {
      await ctx.db.patch("users", user._id, {
        workspaceIds: user.workspaceIds.filter((id) => id !== workspace._id),
      });
    }
    return { deleted: true };
  },
});

/** The signed-in user's own workspaces, for their switcher. Empty for anyone else. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const principal = await requireSignedIn(ctx);
    if (principal.role !== "user") return [];
    const rows = await Promise.all(
      principal.workspaceIds.map((id) => ctx.db.get("workspaces", id))
    );
    return await Promise.all(
      rows
        .filter((row): row is Doc<"workspaces"> => row !== null && row.status !== "archived")
        .map(async (row) => ({
          _id: row._id,
          slug: row.slug,
          name: row.name,
          logoSrc: await logoSrcFor(ctx, row),
        }))
    );
  },
});

/**
 * A workspace for one website the signed-in user builds on Magicwebs, added
 * to their own list so it shows in their switcher. Called by Magicwebs as the
 * user, so nothing here trusts the caller beyond who they are.
 */
export const createForUser = mutation({
  args: {
    name: v.string(),
    website: v.optional(v.string()),
    description: v.optional(v.string()),
    timezone: v.optional(v.string()),
    source: v.optional(v.literal("signup")),
  },
  handler: async (ctx, args) => {
    const principal = await requireSignedIn(ctx);
    if (principal.role !== "user") {
      throw new ConvexError("Only a personal account can add a workspace this way.");
    }
    const user = await ctx.db.get("users", principal.userId);
    if (!user) throw new ConvexError("Sign in again to continue.");
    const name = args.name.trim().slice(0, 80);
    if (!name) throw new ConvexError("Give the workspace a name.");

    const timezone =
      args.timezone && isValidTimezone(args.timezone) ? args.timezone : undefined;
    const indian = isIndian({ timezone });
    const { workspaceId, slug } = await insertWorkspace(ctx, {
      name,
      ownerName: user.name,
      website: args.website?.trim() || undefined,
      description: args.description?.trim().slice(0, 2000) || undefined,
      timezone,
      locale: indian ? "en-IN" : undefined,
      currency: indian ? "INR" : "USD",
      source: args.source ?? "magicwebs",
    });
    await ctx.db.patch("users", user._id, {
      workspaceIds: [...user.workspaceIds, workspaceId],
    });
    return { slug };
  },
});

export const getInternal = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    return await ctx.db.get("workspaces", args.workspaceId);
  },
});

// Convenience for the "start from a template" flow on the empty dashboard.
export const seedDemo = mutation({
  args: {},
  handler: async (ctx): Promise<{ workspaceId: Id<"workspaces">; slug: string }> => {
    await requireEveryWorkspace(ctx);
    return await insertWorkspace(ctx, {
      name: "Northwind Print Co",
      tagline: "Commercial print, packaging and merchandise",
      description:
        "Northwind Print Co is a commercial printer supplying business stationery, marketing print, packaging and branded merchandise to UK businesses. Quotes are prepared by the sales team; the bot never quotes prices itself.",
      industry: "Commercial printing",
      website: "https://example.com",
      supportEmail: "hello@example.com",
      locale: "en-GB",
      timezone: "Europe/London",
      currency: "GBP",
      facts: [
        { key: "Founded", value: "1982" },
        { key: "Delivery", value: "UK mainland only, 3–7 working days" },
        { key: "Minimum order", value: "£75 excluding VAT" },
      ],
    });
  },
});
