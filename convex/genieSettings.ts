import { ConvexError, v, type Infer } from "convex/values";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation } from "./functions";
import { AuthError, getPrincipal, principalKey } from "./lib/auth";
import { fileUrl } from "./lib/files";
import { GENIE_SPEEDS, GENIE_VOICE_ID, VOICES, isVoiceId } from "./lib/voices";
import { genieLanguage, genieLength, genieSpeed, genieTone } from "./schema/genie";

const ORBS = ["magic", "ocean", "sunset", "forest", "rose", "violet", "gold", "midnight"];
const EYES = ["navy", "black", "teal", "violet", "rose", "amber", "emerald", "sky"];

export type GenieSettings = {
  voiceId: string;
  speed: Infer<typeof genieSpeed>;
  tone: Infer<typeof genieTone>;
  length: Infer<typeof genieLength>;
  language: Infer<typeof genieLanguage>;
  orb: string;
  eyes: string;
  bargeIn: boolean;
  shake: boolean;
};

function resolve(row: Doc<"genieSettings"> | null): GenieSettings {
  return {
    voiceId: row?.voiceId && isVoiceId(row.voiceId) ? row.voiceId : GENIE_VOICE_ID,
    speed: row?.speed ?? "normal",
    tone: row?.tone ?? "friendly",
    length: row?.length ?? "balanced",
    language: row?.language ?? "auto",
    orb: row?.orb && ORBS.includes(row.orb) ? row.orb : "magic",
    eyes: row?.eyes && EYES.includes(row.eyes) ? row.eyes : "navy",
    bargeIn: row?.bargeIn ?? true,
    shake: row?.shake ?? true,
  };
}

async function rowFor(ctx: QueryCtx, owner: string) {
  return await ctx.db
    .query("genieSettings")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .unique();
}

export async function settingsFor(ctx: QueryCtx, owner: string) {
  const settings = resolve(await rowFor(ctx, owner));
  return { ...settings, speedValue: GENIE_SPEEDS[settings.speed] };
}

export const get = query({
  args: {},
  handler: async (ctx): Promise<GenieSettings> => {
    const principal = await getPrincipal(ctx);
    return resolve(principal ? await rowFor(ctx, principalKey(principal)) : null);
  },
});

export const voices = query({
  args: {},
  handler: async () => VOICES,
});

export const save = mutation({
  args: {
    voiceId: v.optional(v.string()),
    speed: v.optional(genieSpeed),
    tone: v.optional(genieTone),
    length: v.optional(genieLength),
    language: v.optional(genieLanguage),
    orb: v.optional(v.string()),
    eyes: v.optional(v.string()),
    bargeIn: v.optional(v.boolean()),
    shake: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const principal = await getPrincipal(ctx);
    if (!principal) throw new AuthError("Sign in to continue.");
    if (args.voiceId !== undefined && !isVoiceId(args.voiceId)) {
      throw new ConvexError("That voice is not available.");
    }
    if (args.orb !== undefined && !ORBS.includes(args.orb)) {
      throw new ConvexError("That colour is not available.");
    }
    if (args.eyes !== undefined && !EYES.includes(args.eyes)) {
      throw new ConvexError("That colour is not available.");
    }
    const owner = principalKey(principal);
    const row = await rowFor(ctx, owner);
    const updatedAt = Date.now();
    if (row) await ctx.db.patch("genieSettings", row._id, { ...args, updatedAt });
    else await ctx.db.insert("genieSettings", { owner, ...args, updatedAt });
    return null;
  },
});

export const cachedPreview = internalQuery({
  args: { voiceId: v.string(), speed: genieSpeed },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("genieVoicePreviews")
      .withIndex("by_voice", (q) => q.eq("voiceId", args.voiceId).eq("speed", args.speed))
      .first();
    return row ? fileUrl(row.audioKey) : null;
  },
});

export const keepPreview = internalMutation({
  args: { voiceId: v.string(), speed: genieSpeed, audioKey: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("genieVoicePreviews")
      .withIndex("by_voice", (q) => q.eq("voiceId", args.voiceId).eq("speed", args.speed))
      .first();
    if (!existing) await ctx.db.insert("genieVoicePreviews", args);
    return null;
  },
});
