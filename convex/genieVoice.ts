"use node";

import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { hear, logHearing, toSpeech } from "./lib/speech";
import { r2 } from "./lib/files";
import type { Id } from "./_generated/dataModel";
import { GENIE_PREVIEW_LINE, GENIE_SPEEDS, isVoiceId } from "./lib/voices";
import { genieSpeed } from "./schema/genie";
const MAX_TURN_SECONDS = 60;
const NOISE_PHRASES = new Set([
  "you",
  "thank you",
  "thanks",
  "thank you very much",
  "thank you for watching",
  "thanks for watching",
  "please subscribe",
  "subscribe",
  "bye",
  "bye bye",
  "uh",
  "um",
  "hmm",
  "mm",
  "ah",
  "oh",
]);

function isNoise(text: string) {
  const words = text
    .replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !words || NOISE_PHRASES.has(words);
}

type Turn = { text: string; threadId: Id<"genieThreads"> | null; run: number | null };

export const ask = action({
  args: {
    workspaceId: v.id("workspaces"),
    threadId: v.optional(v.id("genieThreads")),
    audio: v.optional(v.bytes()),
    seconds: v.optional(v.number()),
    approve: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<Turn> => {
    const { workspaceId, threadId } = args;
    if (!args.audio) {
      if (args.approve === undefined || !threadId) throw new ConvexError("Say something first.");
      await ctx.runQuery(internal.genieVoiceDb.check, { workspaceId });
      const turn = await ctx.runMutation(internal.genie.voiceTurn, {
        workspaceId,
        threadId,
        approve: args.approve,
      });
      return { text: "", ...turn };
    }
    const audio = args.audio;
    const [, heard] = await Promise.all([
      ctx.runQuery(internal.genieVoiceDb.check, { workspaceId }),
      hear(audio),
    ]);
    const spoken = heard.seconds ?? Math.min(Math.max(args.seconds ?? 0, 0), MAX_TURN_SECONDS);
    const billed = Promise.all([
      ctx.runMutation(internal.genieVoiceDb.spend, { workspaceId, seconds: spoken }),
      logHearing(ctx, { workspaceId }, spoken, audio.byteLength),
    ]);
    if (isNoise(heard.text)) {
      await billed;
      return { text: "", threadId: threadId ?? null, run: null };
    }
    const [turn] = await Promise.all([
      ctx.runMutation(internal.genie.voiceTurn, { workspaceId, threadId, text: heard.text }),
      billed,
    ]);
    return { text: heard.text, ...turn };
  },
});

export const preview = action({
  args: { voiceId: v.string(), speed: genieSpeed },
  handler: async (ctx, args): Promise<{ url: string }> => {
    if (!(await ctx.auth.getUserIdentity())) throw new ConvexError("Sign in to continue.");
    if (!isVoiceId(args.voiceId)) throw new ConvexError("That voice is not available.");
    const cached = await ctx.runQuery(internal.genieSettings.cachedPreview, args);
    if (cached) return { url: cached };
    const speech = await toSpeech(GENIE_PREVIEW_LINE, args.voiceId, GENIE_SPEEDS[args.speed]);
    const audioKey = await r2.store(ctx, speech.bytes, {
      key: `speech/previews/${args.voiceId}-${args.speed}-${crypto.randomUUID()}`,
      type: speech.mediaType,
    });
    await ctx.runMutation(internal.genieSettings.keepPreview, { ...args, audioKey });
    const url = await ctx.runQuery(internal.genieSettings.cachedPreview, args);
    if (!url) throw new ConvexError("The voice sample is not available right now.");
    return { url };
  },
});
