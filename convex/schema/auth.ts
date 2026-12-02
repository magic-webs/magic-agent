import { defineTable } from "convex/server";
import { v } from "convex/values";
import { adminScope } from "./validators";

export const authTables = {
  admins: defineTable({
    email: v.string(),
    name: v.optional(v.string()),
    passwordHash: v.string(),
    role: v.optional(v.union(v.literal("admin"), v.literal("member"))),
    /** A member's platform role; what it opens, and whether every workspace. */
    roleId: v.optional(v.id("adminRoles")),
    workspaceIds: v.optional(v.array(v.id("workspaces"))),
    createdAt: v.number(),
    lastLoginAt: v.optional(v.number()),
  })
    .index("by_email", ["email"])
    .index("by_role", ["roleId"]),

  adminRoles: defineTable({
    name: v.string(),
    description: v.optional(v.string()),
    scopes: v.array(adminScope),
    /** Areas among `scopes` opened to look at only. */
    viewOnly: v.optional(v.array(adminScope)),
    allWorkspaces: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_name", ["name"]),

  users: defineTable({
    email: v.string(),
    name: v.optional(v.string()),
    passwordHash: v.string(),
    workspaceIds: v.array(v.id("workspaces")),
    /** The platform team member who created the login; unset for an administrator. */
    createdBy: v.optional(v.id("admins")),
    createdAt: v.number(),
    lastLoginAt: v.optional(v.number()),
  })
    .index("by_email", ["email"])
    .index("by_createdBy", ["createdBy"]),

  workspaceCredentials: defineTable({
    workspaceId: v.id("workspaces"),
    passwordHash: v.string(),
    status: v.union(v.literal("active"), v.literal("revoked")),
    mustChangePassword: v.boolean(),
    issuedAt: v.number(),
    updatedAt: v.number(),
    lastLoginAt: v.optional(v.number()),
  }).index("by_workspace", ["workspaceId"]),

  memberCredentials: defineTable({
    workspaceId: v.id("workspaces"),
    memberId: v.id("teamMembers"),
    username: v.string(),
    email: v.optional(v.string()),
    passwordHash: v.string(),
    status: v.union(v.literal("active"), v.literal("revoked")),
    issuedAt: v.number(),
    updatedAt: v.number(),
    lastLoginAt: v.optional(v.number()),
  })
    .index("by_member", ["memberId"])
    .index("by_username", ["username"])
    .index("by_email", ["email"])
    .index("by_workspace", ["workspaceId"]),

  authSessions: defineTable({
    tokenHash: v.string(),
    role: v.union(
      v.literal("admin"),
      v.literal("workspace"),
      v.literal("member"),
      v.literal("user")
    ),
    adminId: v.optional(v.id("admins")),
    workspaceId: v.optional(v.id("workspaces")),
    memberId: v.optional(v.id("teamMembers")),
    userId: v.optional(v.id("users")),
    createdAt: v.number(),
    expiresAt: v.number(),
    lastUsedAt: v.number(),
    source: v.optional(
      v.union(
        v.literal("web"),
        v.literal("app"),
        v.literal("mcp"),
        v.literal("magicwebs")
      )
    ),
    device: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    endedReason: v.optional(v.literal("replaced")),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_workspace", ["workspaceId"])
    .index("by_admin", ["adminId"])
    .index("by_member", ["memberId"])
    .index("by_user", ["userId"]),

  authChallenges: defineTable({
    tokenHash: v.string(),
    stage: v.union(v.literal("twoFactor"), v.literal("replace")),
    role: v.union(
      v.literal("admin"),
      v.literal("workspace"),
      v.literal("member"),
      v.literal("user")
    ),
    adminId: v.optional(v.id("admins")),
    workspaceId: v.optional(v.id("workspaces")),
    memberId: v.optional(v.id("teamMembers")),
    userId: v.optional(v.id("users")),
    source: v.union(
      v.literal("web"),
      v.literal("app"),
      v.literal("mcp"),
      v.literal("magicwebs")
    ),
    device: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
  }).index("by_tokenHash", ["tokenHash"]),

  /** A sign-up from the website, held until its emailed code comes back. */
  signups: defineTable({
    tokenHash: v.string(),
    email: v.string(),
    name: v.string(),
    /** Unset for an account opened from Magicwebs, which gets a workspace per website instead. */
    businessName: v.optional(v.string()),
    passwordHash: v.string(),
    timezone: v.optional(v.string()),
    locale: v.optional(v.string()),
    brief: v.optional(v.string()),
    codeHash: v.string(),
    attempts: v.number(),
    sends: v.number(),
    sentAt: v.number(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_email", ["email"]),

  socialSignIns: defineTable({
    tokenHash: v.string(),
    stage: v.union(v.literal("state"), v.literal("ticket"), v.literal("signUp")),
    provider: v.union(v.literal("google"), v.literal("apple")),
    client: v.union(v.literal("web"), v.literal("app")),
    verifierHash: v.optional(v.string()),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    device: v.optional(v.string()),
    expiresAt: v.number(),
  }).index("by_tokenHash", ["tokenHash"]),

  twoFactor: defineTable({
    principal: v.string(),
    secret: v.string(),
    status: v.union(v.literal("pending"), v.literal("active")),
    recoveryCodeHashes: v.array(v.string()),
    lastUsedStep: v.optional(v.number()),
    failedAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    createdAt: v.number(),
    enabledAt: v.optional(v.number()),
  }).index("by_principal", ["principal"]),

  passkeys: defineTable({
    principal: v.string(),
    role: v.union(
      v.literal("admin"),
      v.literal("workspace"),
      v.literal("member"),
      v.literal("user")
    ),
    adminId: v.optional(v.id("admins")),
    workspaceId: v.optional(v.id("workspaces")),
    memberId: v.optional(v.id("teamMembers")),
    userId: v.optional(v.id("users")),
    credentialId: v.string(),
    publicKey: v.string(),
    counter: v.number(),
    transports: v.optional(v.array(v.string())),
    name: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_principal", ["principal"])
    .index("by_credentialId", ["credentialId"]),

  passkeyChallenges: defineTable({
    challenge: v.string(),
    purpose: v.union(v.literal("register"), v.literal("login")),
    principal: v.optional(v.string()),
    expiresAt: v.number(),
  }).index("by_challenge", ["challenge"]),

  mcpTokens: defineTable({
    workspaceId: v.id("workspaces"),
    tokenHash: v.string(),
    prefix: v.string(),
    issuedAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_hash", ["tokenHash"]),

  adminMcpTokens: defineTable({
    adminId: v.id("admins"),
    name: v.optional(v.string()),
    tokenHash: v.string(),
    prefix: v.string(),
    issuedAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_admin", ["adminId"])
    .index("by_hash", ["tokenHash"]),
};
