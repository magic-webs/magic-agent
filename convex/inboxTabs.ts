import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireArea, type Principal } from "./lib/auth";

const MAX_TABS = 12;

const filters = v.object({
  status: v.optional(v.string()),
  agent: v.optional(v.string()),
  channel: v.optional(v.string()),
  assignee: v.optional(v.string()),
  stage: v.optional(v.string()),
  tag: v.optional(v.string()),
  activity: v.optional(v.string()),
  bots: v.optional(v.string()),
});

function ownerOf(principal: Principal): string {
  if (principal.role === "admin") return `admin:${principal.adminId}`;
  if (principal.role === "member") return `member:${principal.memberId}`;
  return "workspace";
}

function cleanName(name: string) {
  const trimmed = name.trim().slice(0, 40);
  if (!trimmed) throw new ConvexError("Give the tab a name.");
  return trimmed;
}

async function ownTab(ctx: MutationCtx, tabId: Id<"inboxTabs">) {
  const tab = await ctx.db.get("inboxTabs", tabId);
  if (!tab) return null;
  const principal = await requireArea(ctx, tab.workspaceId, "inbox");
  if (tab.owner !== ownerOf(principal)) throw new ConvexError("This tab is not yours.");
  return tab;
}

export const list = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "inbox");
    const rows = await ctx.db
      .query("inboxTabs")
      .withIndex("by_workspace_owner", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("owner", ownerOf(principal))
      )
      .take(MAX_TABS);
    return rows.map((row) => ({ _id: row._id, name: row.name, filters: row.filters }));
  },
});

export const create = mutation({
  args: { workspaceId: v.id("workspaces"), name: v.string(), filters },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "inbox");
    const owner = ownerOf(principal);
    const existing = await ctx.db
      .query("inboxTabs")
      .withIndex("by_workspace_owner", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("owner", owner)
      )
      .take(MAX_TABS);
    if (existing.length >= MAX_TABS) {
      throw new ConvexError(`You can keep up to ${MAX_TABS} tabs. Remove one first.`);
    }
    return await ctx.db.insert("inboxTabs", {
      workspaceId: args.workspaceId,
      owner,
      name: cleanName(args.name),
      filters: args.filters,
    });
  },
});

export const update = mutation({
  args: { tabId: v.id("inboxTabs"), name: v.string(), filters },
  handler: async (ctx, args) => {
    const tab = await ownTab(ctx, args.tabId);
    if (!tab) throw new ConvexError("This tab no longer exists.");
    await ctx.db.patch("inboxTabs", tab._id, { name: cleanName(args.name), filters: args.filters });
  },
});

export const remove = mutation({
  args: { tabId: v.id("inboxTabs") },
  handler: async (ctx, args) => {
    const tab = await ownTab(ctx, args.tabId);
    if (tab) await ctx.db.delete("inboxTabs", tab._id);
  },
});
