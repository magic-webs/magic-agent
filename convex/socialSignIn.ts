import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery } from "./_generated/server";
import { internalMutation } from "./functions";
import { loginEmailTaken } from "./authDb";
import { insertWorkspace } from "./workspaces";
import { isIndian } from "./lib/currency";
import { isValidLocale, isValidTimezone } from "./lib/regional";

const provider = v.union(v.literal("google"), v.literal("apple"));
const client = v.union(v.literal("web"), v.literal("app"));
const stage = v.union(v.literal("state"), v.literal("ticket"), v.literal("signUp"));

export const put = internalMutation({
  args: {
    tokenHash: v.string(),
    stage,
    provider,
    client,
    verifierHash: v.optional(v.string()),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    device: v.optional(v.string()),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("socialSignIns", args);
  },
});

export const take = internalMutation({
  args: { tokenHash: v.string(), stage },
  handler: async (ctx, args): Promise<Doc<"socialSignIns"> | null> => {
    const row = await ctx.db
      .query("socialSignIns")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();
    if (!row) return null;
    await ctx.db.delete("socialSignIns", row._id);
    if (row.stage !== args.stage || row.expiresAt < Date.now()) return null;
    return row;
  },
});

export const accountByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (
    ctx,
    args
  ): Promise<
    | { role: "admin"; adminId: Id<"admins"> }
    | { role: "user"; userId: Id<"users"> }
    | { role: "member"; memberId: Id<"teamMembers">; workspaceId: Id<"workspaces"> }
    | null
  > => {
    const admin = await ctx.db
      .query("admins")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .unique();
    if (admin) return { role: "admin", adminId: admin._id };
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .unique();
    if (user) return { role: "user", userId: user._id };
    const member = await ctx.db
      .query("memberCredentials")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();
    if (member?.status === "active") {
      return { role: "member", memberId: member.memberId, workspaceId: member.workspaceId };
    }
    return null;
  },
});

export const createAccount = internalMutation({
  args: {
    email: v.string(),
    name: v.string(),
    businessName: v.string(),
    passwordHash: v.string(),
    timezone: v.optional(v.string()),
    locale: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ ok: true; userId: Id<"users">; slug: string } | { ok: false }> => {
    if (await loginEmailTaken(ctx, args.email)) return { ok: false };
    const timezone = args.timezone && isValidTimezone(args.timezone) ? args.timezone : undefined;
    const indian = isIndian({ timezone });
    const { workspaceId, slug } = await insertWorkspace(ctx, {
      name: args.businessName,
      ownerName: args.name,
      timezone,
      locale: args.locale && isValidLocale(args.locale) ? args.locale : indian ? "en-IN" : undefined,
      currency: indian ? "INR" : "USD",
      source: "signup",
    });
    const userId = await ctx.db.insert("users", {
      email: args.email,
      name: args.name,
      passwordHash: args.passwordHash,
      workspaceIds: [workspaceId],
      createdAt: Date.now(),
    });
    return { ok: true, userId, slug };
  },
});

export const deleteExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const row of await ctx.db.query("socialSignIns").collect()) {
      if (row.expiresAt < now) await ctx.db.delete("socialSignIns", row._id);
    }
  },
});
