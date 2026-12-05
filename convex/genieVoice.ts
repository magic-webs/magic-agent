"use node";

import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { hear, logHearing, toSpeech } from "./lib/speech";
import type { Id } from "./_generated/dataModel";
import { GENIE_VOICE_ID, MP3_BYTES_PER_SECOND, approvalLine, spokenText } from "./lib/voices";
const MAX_TURN_SECONDS = 60;
const FIRST_PART_CHARS = 140;
const PART_CHARS = 420;

export const transcribe = action({
  args: { workspaceId: v.id("workspaces"), audio: v.bytes(), seconds: v.number() },
  handler: async (ctx, args): Promise<{ text: string }> => {
    const [, heard] = await Promise.all([
      ctx.runQuery(internal.genieVoiceDb.check, { workspaceId: args.workspaceId }),
      hear(args.audio),
    ]);
    const spoken = heard.seconds ?? Math.min(Math.max(args.seconds, 0), MAX_TURN_SECONDS);
    await Promise.all([
      ctx.runMutation(internal.genieVoiceDb.spend, {
        workspaceId: args.workspaceId,
        seconds: spoken,
      }),
      logHearing(ctx, { workspaceId: args.workspaceId }, spoken, args.audio.byteLength),
    ]);
    return { text: heard.text };
  },
});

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
    if (!heard.text) {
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

function split(text: string): string[] {
  const sentences = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? [text];
  const parts: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const limit = parts.length ? PART_CHARS : FIRST_PART_CHARS;
    if (current.trim() && current.length + sentence.length > limit) {
      parts.push(current.trim());
      current = "";
    }
    current += sentence;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export const speak = action({
  args: {
    itemId: v.id("genieItems"),
    waiting: v.optional(v.number()),
    part: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ audio: ArrayBuffer; parts: string[] }> => {
    const reply = await ctx.runQuery(internal.genie.replyForSpeech, { itemId: args.itemId });
    const text = spokenText(
      reply.kind === "action" ? approvalLine(reply.text, args.waiting ?? 1) : reply.text
    );
    const parts = split(text);
    const part = parts[args.part ?? 0];
    if (!part) throw new ConvexError("There is nothing to read out.");
    const [, speech] = await Promise.all([
      ctx.runQuery(internal.genieVoiceDb.check, { workspaceId: reply.workspaceId }),
      toSpeech(part, GENIE_VOICE_ID),
    ]);
    await ctx.runMutation(internal.genieVoiceDb.spend, {
      workspaceId: reply.workspaceId,
      seconds: speech.bytes.byteLength / MP3_BYTES_PER_SECOND,
    });
    const { bytes } = speech;
    const audio = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return { audio, parts };
  },
});
