"use node";

import { v } from "convex/values";
import { generateText, isStepCount, streamText, tool, type ModelMessage, type ToolSet } from "ai";
import { z } from "zod";
import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { newFileKey, r2 } from "./lib/files";
import { toSpeech } from "./lib/speech";
import { MP3_BYTES_PER_SECOND, approvalLine, spokenText } from "./lib/voices";
import { aiGateway, gatewayOptions } from "./lib/gateway";
import { DEFAULT_CHAT_MODEL } from "./lib/shared";
import { parseSubject } from "./lib/auth";
import { signAccessToken } from "./auth";
import { toolDefinitions } from "../mcp/src/tools/index.mjs";
import { runWithIdentity } from "../mcp/src/convex.mjs";
import { FULL_INSTRUCTIONS } from "../mcp/src/instructions.mjs";

const MODEL = DEFAULT_CHAT_MODEL;
const MAX_STEPS = 16;
const TOKEN_TTL_S = 15 * 60;
const KEEP_MESSAGES = 60;
const MEMORY_RESULT_CHARS = 6_000;
const SHOWN_CHARS = 1_500;
const CLIP_CHARS = 60;
const LONGEST_CLIP_CHARS = 320;
const CLIPS_KEPT_MS = 10 * 60_000;

/** Upload addresses are useless to a model that cannot PUT; files arrive already uploaded. */
const HIDDEN_TOOLS = new Set(["create_upload_url", "list_workspaces"]);

type Definition = {
  name: string;
  config: {
    title?: string;
    description?: string;
    inputSchema?: Record<string, z.ZodType>;
    annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  };
  run: (args: Record<string, unknown>) => Promise<{
    isError?: boolean;
    content?: { type: string; text?: string }[];
  }>;
};

type ActionRow = {
  toolCallId: string;
  tool: string;
  title?: string;
  input?: string;
  output?: string;
  readOnly?: boolean;
  state?: "pending" | "approved" | "declined" | "done" | "failed";
  approvalId?: string;
};

const DEFINITIONS = (toolDefinitions("workspace") as Definition[]).filter(
  (definition) => !HIDDEN_TOOLS.has(definition.name)
);
const BY_NAME = new Map(DEFINITIONS.map((definition) => [definition.name, definition]));

const isReadOnly = (name: string) =>
  BY_NAME.get(name)?.config.annotations?.readOnlyHint === true;
const isDestructive = (name: string) =>
  BY_NAME.get(name)?.config.annotations?.destructiveHint === true;
const titleOf = (name: string) => BY_NAME.get(name)?.config.title ?? name;

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function buildTools(slug: string): ToolSet {
  const tools: ToolSet = {};
  for (const definition of DEFINITIONS) {
    const shape = { ...definition.config.inputSchema };
    delete shape.workspace;
    tools[definition.name] = tool({
      description: definition.config.description ?? definition.config.title ?? definition.name,
      inputSchema: z.object(shape),
      execute: async (input: Record<string, unknown>) => {
        const result = await definition.run({ ...input, workspace: slug });
        const text = (result.content ?? [])
          .map((part) => part.text ?? "")
          .join("\n")
          .trim();
        if (result.isError) throw new Error(text || "That did not work.");
        return text || "Done.";
      },
    });
  }
  return tools;
}

type Personality = {
  tone: "friendly" | "professional" | "playful";
  length: "short" | "balanced" | "detailed";
  language: "auto" | "english" | "hindi" | "hinglish";
};

const TONE_LINES: Record<Personality["tone"], string> = {
  friendly: "- Warm and friendly, like a helpful colleague.",
  professional: "- Professional and matter-of-fact. No jokes, no exclamation marks.",
  playful: "- Playful and upbeat, with a light touch of humour, but never at the cost of being clear.",
};

const LENGTH_LINES: Record<Personality["length"], string> = {
  short: "- Very short: one or two sentences unless the user asks for more. It is often read on a phone.",
  balanced: "- Short. It is often read on a phone. Lead with the outcome, then the detail.",
  detailed: "- Thorough: lead with the outcome, then explain the detail and the next steps. Still easy to read on a phone.",
};

const LANGUAGE_LINES: Record<Personality["language"], string> = {
  auto: "- Reply in the language the user writes or speaks in.",
  english: "- Always reply in English, whatever language the user uses.",
  hindi: "- Always reply in Hindi, written in Devanagari script, whatever language the user uses.",
  hinglish: "- Always reply in Hinglish: conversational Hindi mixed with English, written in Latin script.",
};

const VOICE_LENGTH: Record<Personality["length"], string> = {
  short: "one or two short spoken sentences",
  balanced: "one to three short spoken sentences",
  detailed: "up to five short spoken sentences",
};

function instructionsFor(
  workspace: { slug: string; name: string; ownerName: string | null; timezone: string; currency: string },
  autoApprove: boolean,
  voice: boolean,
  personality: Personality
) {
  const who = workspace.ownerName ?? workspace.name;
  return [
    `You are Genie, the assistant built into Magic Agent. You work inside the workspace "${workspace.name}" for ${who}, who runs it.`,
    "You set up and run the workspace by calling tools: agents, knowledge, catalogue, record books, leads, inbox, alerts, marketing, Instagram, payments.",
    "",
    "How to work:",
    "- You are already in this workspace. Never ask which workspace, and never pass one.",
    "- Look things up before changing them. Use the list and get tools rather than guessing names or ids.",
    autoApprove
      ? "- Changes run straight away, except deletions, which the user confirms on a card."
      : "- Every change is shown to the user as a card to approve before it runs. Call the tool directly to propose a change; do not ask 'shall I?' in text first.",
    "- When a change is declined, do not try it again. Say what you would do instead, or ask what they want.",
    "- Several small changes that belong together can be proposed at once.",
    "- Never invent a figure, price, id or result. If a tool did not return it, say you do not know.",
    "- Attached files are already uploaded. Pass a document's fileKey to upload_knowledge_file. Images are shown to you: read them yourself — a price list becomes import_products, and an image the user calls their logo goes to set_workspace_logo with its fileKey.",
    `- Money is in ${workspace.currency}; the workspace's timezone is ${workspace.timezone}.`,
    "",
    "How to reply:",
    LENGTH_LINES[personality.length],
    TONE_LINES[personality.tone],
    LANGUAGE_LINES[personality.language],
    "- Plain Markdown: short lists and bold, no headings, no tables.",
    "- No preamble and no sign-off. Do not repeat what the approval cards already say.",
    ...(voice
      ? [
          `- The user is talking to you by voice and hears your reply read aloud. Answer in ${VOICE_LENGTH[personality.length]}, plain text only: no Markdown, lists, links or ids. Offer more detail only if they ask.`,
          "- Before you call a tool, say one short line of what you are doing, like 'Let me check your leads.', so the user is not left in silence. Then answer without repeating it.",
        ]
      : []),
    "",
    "Platform notes:",
    FULL_INSTRUCTIONS,
  ].join("\n");
}

type Part = {
  type: string;
  toolCallId?: string;
  toolName?: string;
  approvalId?: string;
  approved?: boolean;
  reason?: string;
};

/**
 * The SDK only resolves approval responses in the last message. One followed by
 * a new user message leaves its tool call without a result, which the provider
 * rejects on every later turn, so it is answered here as denied.
 */
function settleApprovals(messages: ModelMessage[]): ModelMessage[] {
  const names = new Map<string, string>();
  const requests = new Map<string, string>();
  const answered = new Set<string>();
  for (const message of messages) {
    if (typeof message.content === "string") continue;
    for (const part of message.content as Part[]) {
      if (part.type === "tool-call" && part.toolCallId) names.set(part.toolCallId, part.toolName ?? "");
      if (part.type === "tool-approval-request" && part.approvalId && part.toolCallId) {
        requests.set(part.approvalId, part.toolCallId);
      }
      if (part.type === "tool-result" && part.toolCallId) answered.add(part.toolCallId);
    }
  }
  return messages.map((message, index) => {
    if (message.role !== "tool" || index === messages.length - 1) return message;
    const content = (message.content as Part[]).flatMap((part) => {
      const toolCallId = part.type === "tool-approval-response" ? requests.get(part.approvalId ?? "") : undefined;
      if (!toolCallId || answered.has(toolCallId)) return [part];
      answered.add(toolCallId);
      const reason = part.approved
        ? "The user moved on before this ran."
        : (part.reason ?? "The user declined this.");
      return [
        part,
        {
          type: "tool-result",
          toolCallId,
          toolName: names.get(toolCallId) ?? "",
          output: { type: "execution-denied", reason },
        },
      ];
    });
    return { ...message, content } as ModelMessage;
  });
}

/** Image parts are stored as URL strings; the SDK reads a bare string as base64. */
function hydrate(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (message.role !== "user" || typeof message.content === "string") return message;
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === "image" && typeof part.image === "string" && /^https?:/.test(part.image)
          ? { ...part, image: new URL(part.image) }
          : part
      ),
    } as ModelMessage;
  });
}

/** Big tool results are worth reading once, not carrying in every later turn. */
function compact(messages: ModelMessage[]): ModelMessage[] {
  const shortened = messages.map((message) => {
    if (message.role !== "tool") return message;
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== "tool-result") return part;
        const output = part.output;
        if ((output.type === "text" || output.type === "error-text") && output.value.length > MEMORY_RESULT_CHARS) {
          return { ...part, output: { ...output, value: clip(output.value, MEMORY_RESULT_CHARS) } };
        }
        if (output.type === "json") {
          const text = asText(output.value);
          if (text.length > MEMORY_RESULT_CHARS) {
            return { ...part, output: { type: "text" as const, value: clip(text, MEMORY_RESULT_CHARS) } };
          }
        }
        return part;
      }),
    } as ModelMessage;
  });

  if (shortened.length <= KEEP_MESSAGES) return shortened;
  let start = shortened.length - KEEP_MESSAGES;
  while (start < shortened.length && shortened[start].role !== "user") start++;
  return start < shortened.length ? shortened.slice(start) : shortened.slice(-1);
}

function rowsFrom(content: ReadonlyArray<{ type: string } & Record<string, unknown>>): ActionRow[] {
  const rows: ActionRow[] = [];
  for (const part of content) {
    if (part.type === "tool-call") {
      const name = String(part.toolName);
      rows.push({
        toolCallId: String(part.toolCallId),
        tool: name,
        title: titleOf(name),
        input: clip(asText(part.input), SHOWN_CHARS),
        readOnly: isReadOnly(name),
      });
    } else if (part.type === "tool-result") {
      rows.push({
        toolCallId: String(part.toolCallId),
        tool: String(part.toolName),
        output: clip(asText(part.output), SHOWN_CHARS),
        state: "done",
      });
    } else if (part.type === "tool-error") {
      const error = part.error instanceof Error ? part.error.message : asText(part.error);
      rows.push({
        toolCallId: String(part.toolCallId),
        tool: String(part.toolName),
        output: clip(error, SHOWN_CHARS),
        state: "failed",
      });
    } else if (part.type === "tool-approval-request" && !part.isAutomatic) {
      const call = part.toolCall as { toolCallId: string; toolName: string; input: unknown };
      rows.push({
        toolCallId: call.toolCallId,
        tool: call.toolName,
        title: titleOf(call.toolName),
        input: clip(asText(call.input), SHOWN_CHARS),
        readOnly: false,
        approvalId: String(part.approvalId),
        state: "pending",
      });
    }
  }
  return rows;
}

/** Results of calls approved last turn, which the SDK runs before the first step. */
function resultRows(messages: ModelMessage[]): ActionRow[] {
  const rows: ActionRow[] = [];
  for (const message of messages) {
    if (message.role !== "tool") continue;
    for (const part of message.content) {
      if (part.type !== "tool-result") continue;
      const output = part.output;
      if (output.type === "execution-denied") continue;
      const failed = output.type === "error-text" || output.type === "error-json";
      rows.push({
        toolCallId: part.toolCallId,
        tool: part.toolName,
        output: clip(asText("value" in output ? output.value : ""), SHOWN_CHARS),
        state: failed ? "failed" : "done",
      });
    }
  }
  return rows;
}

function speaker(
  ctx: ActionCtx,
  where: { threadId: Id<"genieThreads">; run: number; workspaceId: Id<"workspaces"> },
  seconds: number,
  voice: { id: string; speed: number }
) {
  let buffer = "";
  let index = 0;
  let left = seconds;
  const jobs: Promise<void>[] = [];

  const say = (raw: string) => {
    const text = spokenText(raw);
    if (!text) return;
    const at = index++;
    jobs.push(
      (async () => {
        let audioKey: string | undefined;
        if (left > 0) {
          try {
            const speech = await toSpeech(text, voice.id, voice.speed);
            audioKey = await r2.store(ctx, speech.bytes, {
              key: newFileKey("speech", where.workspaceId),
              type: speech.mediaType,
            });
            const spent = speech.bytes.byteLength / MP3_BYTES_PER_SECOND;
            left -= spent;
            await ctx.runMutation(internal.genieVoiceDb.spend, {
              workspaceId: where.workspaceId,
              seconds: spent,
            });
          } catch (error) {
            console.error("genie: clip not spoken", error);
          }
        }
        await ctx.runMutation(internal.genie.addClip, {
          threadId: where.threadId,
          run: where.run,
          index: at,
          text,
          audioKey,
        });
      })().catch((error: unknown) => console.error("genie: clip lost", error))
    );
  };

  const cut = () => {
    const ends = [...buffer.matchAll(/[.!?…]+["')\]]*\s+|\n+/g)];
    const enough = index === 0 ? 1 : CLIP_CHARS;
    const end = ends.find((match) => match.index + match[0].length >= enough);
    let at = end ? end.index + end[0].length : 0;
    if (!at && buffer.length > LONGEST_CLIP_CHARS) at = buffer.lastIndexOf(" ") + 1;
    if (!at) return;
    say(buffer.slice(0, at));
    buffer = buffer.slice(at);
  };

  return {
    push(delta: string) {
      buffer += delta;
      cut();
    },
    flush() {
      say(buffer);
      buffer = "";
    },
    say,
    done: () => Promise.all(jobs),
  };
}

export const run = internalAction({
  args: { threadId: v.id("genieThreads"), run: v.number() },
  handler: async (ctx, args) => {
    const context = await ctx.runQuery(internal.genie.context, { threadId: args.threadId });
    if (!context || context.run !== args.run) return null;

    const finish = (fields: { messages?: string; reply?: string; status: "idle" | "waiting" | "failed"; error?: string }) =>
      ctx.runMutation(internal.genie.finish, { threadId: args.threadId, run: args.run, ...fields });

    const parsed = parseSubject(context.subject);
    if (!parsed) {
      await finish({ status: "failed", error: "Sign in again to use Genie." });
      return null;
    }

    const record = async (rows: ActionRow[]) => {
      if (rows.length === 0) return;
      await ctx.runMutation(internal.genie.recordActions, {
        threadId: args.threadId,
        run: args.run,
        actions: rows,
      });
    };

    const history = settleApprovals(JSON.parse(context.messages) as ModelMessage[]);
    const identity = {
      kind: "minted",
      convexUrl: process.env.CONVEX_CLOUD_URL,
      session: {
        sessionToken: "",
        role: parsed.role,
        label: context.workspace.name,
        workspaceSlug: context.workspace.slug,
      },
      mint: () => signAccessToken(context.subject, TOKEN_TTL_S),
    };

    const voice = context.speak
      ? speaker(
          ctx,
          { threadId: args.threadId, run: args.run, workspaceId: context.workspace._id },
          await ctx.runQuery(internal.genieVoiceDb.remaining, { workspaceId: context.workspace._id }),
          { id: context.settings.voiceId, speed: context.settings.speedValue }
        )
      : null;

    try {
      const autoApprove = context.autoApprove;
      const options = async () => ({
        model: aiGateway()(MODEL),
        providerOptions: await gatewayOptions(ctx, MODEL),
        instructions: instructionsFor(context.workspace, autoApprove, context.voice, context.settings),
        messages: hydrate(history),
        tools: buildTools(context.workspace.slug),
        toolApproval: ({ toolCall }: { toolCall: { toolName: string } }) => {
          if (isReadOnly(toolCall.toolName)) return undefined;
          if (isDestructive(toolCall.toolName) || !autoApprove) return "user-approval" as const;
          return undefined;
        },
        stopWhen: isStepCount(MAX_STEPS),
        timeout: { totalMs: 8 * 60_000 },
        temperature: 0.3,
        onStepEnd: async (step: { content: unknown }) => {
          await record(rowsFrom(step.content as never));
        },
      });
      const ask = async () => {
        if (!voice) {
          const done = await generateText(await options());
          return {
            text: done.text,
            content: done.content,
            responseMessages: done.responseMessages,
            totalUsage: done.totalUsage,
          };
        }
        const streaming = streamText(await options());
        for await (const part of streaming.stream) {
          if (part.type === "text-delta") voice.push(part.text);
          else if (part.type === "text-end" || part.type === "finish-step") voice.flush();
          else if (part.type === "error") throw part.error;
        }
        voice.flush();
        return {
          text: await streaming.text,
          content: await streaming.content,
          responseMessages: await streaming.responseMessages,
          totalUsage: await streaming.totalUsage,
        };
      };
      const result = (await runWithIdentity(identity, ask)) as Awaited<ReturnType<typeof ask>>;

      await ctx.runMutation(internal.usage.record, {
        workspaceId: context.workspace._id,
        source: "genie",
        model: MODEL,
        kind: "chat",
        inputTokens: result.totalUsage.inputTokens ?? 0,
        outputTokens: result.totalUsage.outputTokens ?? 0,
      });

      await record(resultRows(result.responseMessages as ModelMessage[]));
      const waiting = result.content.some(
        (part) => part.type === "tool-approval-request" && !part.isAutomatic
      );
      await record(rowsFrom(result.content as never));

      if (voice) {
        const asks = result.content.filter(
          (part) => part.type === "tool-approval-request" && !part.isAutomatic
        ) as { toolCall: { toolName: string } }[];
        if (asks.length) voice.say(approvalLine(titleOf(asks[0].toolCall.toolName), asks.length));
        await voice.done();
      }

      const messages = compact([...history, ...(result.responseMessages as ModelMessage[])]);
      await finish({
        messages: JSON.stringify(messages),
        reply: result.text.trim() || undefined,
        status: waiting ? "waiting" : "idle",
      });
    } catch (error) {
      console.error("genie: run failed", error);
      await voice?.done();
      await finish({
        status: "failed",
        error: "Genie could not finish that. Try again in a moment.",
      });
    }
    if (voice) {
      await ctx.scheduler.runAfter(CLIPS_KEPT_MS, internal.genie.dropClips, {
        threadId: args.threadId,
        before: args.run + 1,
      });
    }
    return null;
  },
});
