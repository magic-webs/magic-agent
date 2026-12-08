import { v, type Infer } from "convex/values";
import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { HandoffShape } from "./lib/prompt";
import type { adReferral } from "./schema";
import { choiceOf, evaluate, JEV_MODEL, probabilityOf, type JevQuestion } from "./lib/jev";
import { fileUrl } from "./lib/files";
import { isInPage } from "./lib/shared";
import { sendOnChannel } from "./lib/channelSend";
import { summarise, type Outbound } from "./lib/whatsappSend";
import { isGreeting, worthClassifying } from "./lib/welcomeMenu";
import {
  checkFormat,
  DEFAULT_RESUME,
  fillPlaceholders,
  FLOW_ANSWER_PROBABILITY,
  FLOW_FRESH_MS,
  FLOW_LIMITS,
  FLOW_MATCH_CONFIDENCE,
  FLOW_START_CONFIDENCE,
  matchesKeyword,
  matchOption,
  NODE_LABEL,
  nextNodeId,
  nodeById,
  nodeOutbound,
  normalise,
  parseReplyId,
  replyIdFor,
  RESUME_HANDLE,
  startNode,
  STOP_HANDLE,
  withinHours,
  type FlowNode,
} from "./lib/flows";

type Flow = Doc<"flows">;
type Session = Doc<"flowSessions">;
type Pair = { key: string; value: string };

export type FlowTrace = {
  toolName: string;
  toolInput: string;
  toolOutput: string;
  toolOk: boolean;
};

export type FlowEnv = {
  ctx: ActionCtx;
  workspace: Doc<"workspaces">;
  agentId: Id<"agents">;
  conversationId: Id<"conversations">;
  contactId: Id<"contacts">;
  channelType: Doc<"channels">["type"];
  contact: {
    name?: string;
    phone?: string;
    email?: string;
    company?: string;
    attributes: Pair[];
  };
  deliver: (message: Outbound) => Promise<unknown>;
  trace: FlowTrace[];
};

export type FlowOutcome =
  | { kind: "none" }
  | { kind: "answered" }
  | {
      kind: "ai";
      agentId?: Id<"agents">;
      handoff: HandoffShape;
      paused: boolean;
      resume?: { flowId: Id<"flows">; nodeId: string };
    };

type State = { answers: Pair[]; path: string[] };

const NONE: FlowOutcome = { kind: "none" };

function note(env: FlowEnv, toolName: string, input: unknown, output: unknown, ok = true) {
  env.trace.push({
    toolName,
    toolInput: JSON.stringify(input),
    toolOutput: JSON.stringify(output),
    toolOk: ok,
  });
}

async function ask(env: FlowEnv, state: string, questions: Record<string, JevQuestion>) {
  const result = await evaluate(state, questions);
  await env.ctx.runMutation(internal.usage.record, {
    workspaceId: env.workspace._id,
    agentId: env.agentId,
    conversationId: env.conversationId,
    source: "chat",
    channelType: env.channelType,
    model: JEV_MODEL,
    kind: "chat",
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  });
  return result.answers;
}

function valuesOf(env: FlowEnv, answers: Pair[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const pair of env.contact.attributes) values[pair.key.toLowerCase()] = pair.value;
  if (env.contact.name) values.name = env.contact.name;
  if (env.contact.phone) values.phone = env.contact.phone;
  if (env.contact.email) values.email = env.contact.email;
  if (env.contact.company) values.company = env.contact.company;
  for (const pair of answers) values[pair.key.toLowerCase()] = pair.value;
  return values;
}

function fill(env: FlowEnv, answers: Pair[]) {
  const values = valuesOf(env, answers);
  return (text: string) =>
    fillPlaceholders(text, values)
      .replace(/[ \t]+([,.!?])/g, "$1")
      .replace(/[ \t]{2,}/g, " ");
}

function remember(answers: Pair[], key: string | undefined, value: string): Pair[] {
  const field = key?.trim();
  if (!field) return answers;
  return [...answers.filter((pair) => pair.key !== field), { key: field, value }];
}

function stepName(node: FlowNode): string {
  return node.label?.trim() || NODE_LABEL[node.type];
}

function summaryOf(flow: Flow, state: State, extra?: string): string {
  const lines = [`Steps so far: ${state.path.join(" → ") || "none"}.`];
  if (state.answers.length) {
    lines.push(`Answers: ${state.answers.map((pair) => `${pair.key}: ${pair.value}`).join("; ")}.`);
  }
  if (extra) lines.push(extra);
  return `The customer has been going through the "${flow.name}" flow. ${lines.join(" ")}`;
}

function waitingFor(node: FlowNode): string {
  if (node.type === "ask") return `answer the question "${node.text ?? ""}"`;
  const titles = (node.options ?? []).map((option) => `"${option.title}"`).join(", ");
  return `pick one of ${titles} in reply to "${node.text ?? ""}"`;
}

async function loadFlow(env: FlowEnv, flowId: Id<"flows">): Promise<Flow | null> {
  const flow = await env.ctx.runQuery(internal.flows.load, { flowId });
  if (!flow || flow.workspaceId !== env.workspace._id || flow.status !== "active") return null;
  return flow;
}

async function send(env: FlowEnv, flow: Flow, node: FlowNode, answers: Pair[]): Promise<number> {
  const messages = nodeOutbound(
    node,
    (handle) => replyIdFor(flow._id, node.id, handle),
    fill(env, answers),
    fileUrl
  );
  let sent = 0;
  for (const message of messages) {
    try {
      await env.deliver(message);
      sent++;
    } catch (error) {
      console.warn("[flows] could not send a step", error);
      note(env, "flow_step", { flow: flow.name, step: stepName(node) }, String(error), false);
      if (sent === 0) throw error;
    }
  }
  return sent;
}

async function wait(
  env: FlowEnv,
  flow: Flow,
  node: FlowNode,
  state: State,
  restart: boolean,
  retries?: number
) {
  await env.ctx.runMutation(internal.flows.saveSession, {
    workspaceId: env.workspace._id,
    conversationId: env.conversationId,
    flowId: flow._id,
    nodeId: node.id,
    status: "waiting",
    answers: state.answers,
    path: state.path,
    ...(retries ? { retries } : {}),
    restart,
  });
}

async function pause(env: FlowEnv, session: Session) {
  await env.ctx.runMutation(internal.flows.saveSession, {
    workspaceId: env.workspace._id,
    conversationId: env.conversationId,
    flowId: session.flowId,
    nodeId: session.nodeId,
    status: "paused",
    answers: session.answers,
    path: session.path,
    restart: false,
  });
}

async function finish(env: FlowEnv) {
  await env.ctx.runMutation(internal.flows.clearSession, {
    conversationId: env.conversationId,
  });
}

async function holds(env: FlowEnv, node: FlowNode, answers: Pair[]): Promise<boolean> {
  const condition = node.condition;
  if (!condition) return false;
  switch (condition.kind) {
    case "hours":
      return withinHours(condition, env.workspace.timezone, Date.now());
    case "channel":
      return env.channelType === condition.value;
    case "tag": {
      const tags = await env.ctx.runQuery(internal.flows.contactTags, {
        contactId: env.contactId,
      });
      const wanted = condition.value?.trim().toLowerCase() ?? "";
      return tags.some((tag) => tag.toLowerCase() === wanted);
    }
    case "field": {
      const value = valuesOf(env, answers)[condition.field?.trim().toLowerCase() ?? ""]?.trim() ?? "";
      const expected = condition.value?.trim().toLowerCase() ?? "";
      switch (condition.op ?? "is_set") {
        case "is_set":
          return value.length > 0;
        case "not_set":
          return value.length === 0;
        case "equals":
          return value.toLowerCase() === expected;
        case "contains":
          return expected.length > 0 && value.toLowerCase().includes(expected);
      }
    }
  }
  return false;
}

const RECORD_SOURCE: Record<Doc<"channels">["type"], "whatsapp" | "web" | "instagram" | "rcs" | "telegram" | "messenger" | "api"> = {
  whatsapp: "whatsapp",
  web: "web",
  voice: "web",
  phone: "api",
  instagram: "instagram",
  rcs: "rcs",
  telegram: "telegram",
  messenger: "messenger",
};

async function act(env: FlowEnv, flow: Flow, node: FlowNode, answers: Pair[]): Promise<Pair[]> {
  const fillText = fill(env, answers);
  try {
    if (node.action === "tag" && node.tag) {
      const tag = fillText(node.tag).trim();
      await env.ctx.runMutation(internal.flows.tagContact, { contactId: env.contactId, tag });
      note(env, "flow_action", { flow: flow.name, tag }, { ok: true });
    }
    if (node.action === "field" && node.field && node.value) {
      const value = fillText(node.value).trim();
      if (value) {
        await env.ctx.runMutation(internal.conversations.saveContactDetail, {
          contactId: env.contactId,
          field: node.field,
          value,
        });
        answers = remember(answers, node.field, value);
      }
      note(env, "flow_action", { flow: flow.name, field: node.field, value }, { ok: true });
    }
    if (node.action === "record" && node.bookId) {
      const values = (node.values ?? [])
        .map((pair) => ({ key: pair.key, value: fillText(pair.value).trim() }))
        .filter((pair) => pair.value);
      const filed = await env.ctx.runMutation(internal.records.fileFromTool, {
        bookId: node.bookId,
        agentId: env.agentId,
        conversationId: env.conversationId,
        contactId: env.contactId,
        source: RECORD_SOURCE[env.channelType],
        person: {
          ...(env.contact.name ? { name: env.contact.name } : {}),
          ...(env.contact.phone ? { phone: env.contact.phone } : {}),
          ...(env.contact.email ? { email: env.contact.email } : {}),
          ...(env.contact.company ? { company: env.contact.company } : {}),
        },
        values,
        notes: `Filed by the "${flow.name}" flow`,
      });
      answers = remember(answers, "reference", filed.reference);
      note(env, "flow_action", { flow: flow.name, record: node.bookId, values }, filed);
    }
  } catch (error) {
    console.warn("[flows] action failed", error);
    note(env, "flow_action", { flow: flow.name, step: stepName(node) }, String(error), false);
  }
  return answers;
}

async function escalate(env: FlowEnv, flow: Flow, node: FlowNode, state: State) {
  const { assignedTo } = await env.ctx.runMutation(internal.conversations.markEscalated, {
    conversationId: env.conversationId,
    agentId: env.agentId,
    department: node.department ?? "support",
  });
  await env.ctx.runAction(internal.webhooks.deliver, {
    workspaceId: env.workspace._id,
    event: "escalation",
    data: {
      reason: node.note?.trim() || `The "${flow.name}" flow handed the customer to the team`,
      department: node.department ?? "support",
      summary: summaryOf(flow, state),
      agent: `Flow: ${flow.name}`,
      assignedTo,
      conversationId: env.conversationId,
      contact: env.contact,
    },
  });
  note(env, "flow_handover", { flow: flow.name }, { assignedTo });
}

/** Walks the flow from `nodeId`, sending each step, until it waits for the customer or ends. */
async function advance(
  env: FlowEnv,
  startFlow: Flow,
  nodeId: string | undefined,
  initial: State,
  restart: boolean
): Promise<FlowOutcome> {
  let flow = startFlow;
  let current = nodeId;
  const state: State = { answers: [...initial.answers], path: [...initial.path] };
  let sent = 0;
  const visited = new Set<string>();

  for (let step = 0; current && step < FLOW_LIMITS.steps; step++) {
    const node = nodeById(flow, current);
    if (!node) break;
    const key = `${flow._id}:${node.id}`;
    if (visited.has(key) && node.type !== "message" && node.type !== "ask") break;
    visited.add(key);
    if (node.type !== "start") state.path.push(stepName(node));

    switch (node.type) {
      case "start":
        current = nextNodeId(flow, node.id);
        continue;
      case "message": {
        sent += await send(env, flow, node, state.answers);
        note(env, "flow_step", { flow: flow.name, step: stepName(node) }, { sent: true });
        if (node.options?.length) {
          await wait(env, flow, node, state, restart);
          return { kind: "answered" };
        }
        current = nextNodeId(flow, node.id);
        continue;
      }
      case "ask": {
        sent += await send(env, flow, node, state.answers);
        note(env, "flow_step", { flow: flow.name, step: stepName(node) }, { asked: true });
        await wait(env, flow, node, state, restart);
        return { kind: "answered" };
      }
      case "condition": {
        const yes = await holds(env, node, state.answers);
        note(env, "flow_condition", { flow: flow.name, step: stepName(node) }, { result: yes });
        current = nextNodeId(flow, node.id, yes ? "yes" : "no");
        continue;
      }
      case "action":
        state.answers = await act(env, flow, node, state.answers);
        current = nextNodeId(flow, node.id);
        continue;
      case "ai": {
        await finish(env);
        note(env, "flow_to_ai", { flow: flow.name, agent: node.agentId ?? null }, { ok: true });
        return {
          kind: "ai",
          ...(node.agentId ? { agentId: node.agentId } : {}),
          paused: false,
          handoff: {
            fromBotName: `The "${flow.name}" flow`,
            reason: "The flow has reached the point where a person-like answer is needed.",
            summary: summaryOf(
              flow,
              state,
              node.note?.trim() ? `What to do next: ${node.note.trim()}` : undefined
            ),
          },
        };
      }
      case "human": {
        sent += await send(env, flow, node, state.answers);
        await escalate(env, flow, node, state);
        await finish(env);
        return { kind: "answered" };
      }
      case "flow": {
        const target = node.flowId ? await loadFlow(env, node.flowId) : null;
        if (!target) {
          current = undefined;
          break;
        }
        note(env, "flow_jump", { from: flow.name, to: target.name }, { ok: true });
        flow = target;
        current = startNode(target)?.id;
        restart = true;
        continue;
      }
      case "end": {
        sent += await send(env, flow, node, state.answers);
        await finish(env);
        note(env, "flow_end", { flow: flow.name }, { ok: true });
        return sent > 0 ? { kind: "answered" } : NONE;
      }
    }
  }

  await finish(env);
  return sent > 0 ? { kind: "answered" } : NONE;
}

async function begin(env: FlowEnv, flow: Flow, reason: string): Promise<FlowOutcome> {
  const start = startNode(flow);
  if (!start) return NONE;
  note(env, "flow_start", { flow: flow.name, reason }, { ok: true });
  return await advance(env, flow, start.id, { answers: [], path: [] }, true);
}

function toAi(flow: Flow, session: Session, node: FlowNode): FlowOutcome {
  return {
    kind: "ai",
    paused: true,
    ...(flow.resume.enabled ? { resume: { flowId: flow._id, nodeId: node.id } } : {}),
    handoff: {
      fromBotName: `The "${flow.name}" flow`,
      reason: `The customer wrote something the flow does not cover while it was waiting for them to ${waitingFor(node)}.`,
      summary: summaryOf(
        flow,
        { answers: session.answers, path: session.path },
        "Answer what they asked. Do not repeat the flow's question — they are offered the flow again after your reply."
      ),
    },
  };
}

async function answerWaiting(
  env: FlowEnv,
  session: Session,
  message: string
): Promise<FlowOutcome | null> {
  const flow = await loadFlow(env, session.flowId);
  const node = flow ? nodeById(flow, session.nodeId) : undefined;
  if (!flow || !node) {
    await finish(env);
    return null;
  }
  const state: State = { answers: session.answers, path: session.path };

  if (node.type === "message" && node.options?.length) {
    const options = node.options;
    let picked = matchOption(message, options);
    if (!picked) {
      try {
        const answers = await ask(
          env,
          `A business asked a customer: "${node.text ?? ""}"\nThe choices were: ${options
            .map((option) => option.title)
            .join(", ")}\nThe customer replied: "${message.slice(0, 300)}"`,
          {
            pick: {
              type: "choice",
              instructions: "Which choice did the customer mean, if any",
              criteria: {
                ...Object.fromEntries(
                  options.map((option) => [
                    option.id,
                    `They chose "${option.title}"${option.description ? ` (${option.description})` : ""}, in any wording or language`,
                  ])
                ),
                other:
                  "They asked a question, made a request or said something that is not choosing one of these",
              },
            },
          }
        );
        const choice = choiceOf(answers.pick);
        if (choice && choice.choice !== "other" && choice.confidence >= FLOW_MATCH_CONFIDENCE) {
          picked = options.find((option) => option.id === choice.choice) ?? null;
        }
      } catch (error) {
        console.warn("[flows] choice check failed", error);
      }
    }
    if (!picked) {
      await pause(env, session);
      note(env, "flow_to_ai", { flow: flow.name, waiting: stepName(node) }, { reason: "off the flow" });
      return toAi(flow, session, node);
    }
    note(env, "flow_choice", { flow: flow.name, step: stepName(node) }, { picked: picked.title });
    return await advance(
      env,
      flow,
      nextNodeId(flow, node.id, picked.id),
      { ...state, answers: remember(state.answers, node.field, picked.title) },
      false
    );
  }

  if (node.type === "ask") {
    const format = checkFormat(message, node.validate);
    let accepted = format === true;
    let attempt = false;
    if (!accepted) {
      try {
        const answers = await ask(
          env,
          `A business asked a customer: "${node.text ?? ""}"\nThe customer replied: "${message.slice(0, 300)}"`,
          {
            answer: {
              type: "boolean",
              instructions:
                "Is the reply an answer to that question, rather than a new question, a request or a change of subject",
            },
          }
        );
        attempt = (probabilityOf(answers.answer) ?? 0) >= FLOW_ANSWER_PROBABILITY;
      } catch (error) {
        console.warn("[flows] answer check failed", error);
      }
      accepted = attempt && format === null;
    }

    if (accepted) {
      const value = message.trim().slice(0, 500);
      if (node.field) {
        await env.ctx.runMutation(internal.conversations.saveContactDetail, {
          contactId: env.contactId,
          field: node.field,
          value,
        });
      }
      note(env, "flow_answer", { flow: flow.name, step: stepName(node) }, { saved: node.field });
      return await advance(
        env,
        flow,
        nextNodeId(flow, node.id),
        { ...state, answers: remember(state.answers, node.field, value) },
        false
      );
    }

    if (attempt && format === false && (session.retries ?? 0) < 1) {
      await send(env, flow, node, state.answers);
      await wait(env, flow, node, state, false, (session.retries ?? 0) + 1);
      note(env, "flow_answer", { flow: flow.name, step: stepName(node) }, { retried: true }, false);
      return { kind: "answered" };
    }

    await pause(env, session);
    note(env, "flow_to_ai", { flow: flow.name, waiting: stepName(node) }, { reason: "off the flow" });
    return toAi(flow, session, node);
  }

  await finish(env);
  return null;
}

type Entry = NonNullable<Doc<"workspaces">["flowIndex"]>[number];

async function pickByIntent(
  env: FlowEnv,
  message: string,
  candidates: Entry[],
  greetingFlow: Entry | undefined
): Promise<Entry | null> {
  if (candidates.length === 0 && !greetingFlow) return null;
  try {
    const criteria: Record<string, string> = {};
    candidates.forEach((entry, index) => {
      criteria[`flow_${index}`] = entry.intent!;
    });
    if (greetingFlow) {
      criteria.unclear =
        "Only a greeting, a pleasantry, a single vague word, or a general request for help, with nothing particular named";
    }
    criteria.none = "Something else, a specific request none of the above describes";
    const answers = await ask(
      env,
      `A customer opened a chat with ${env.workspace.name} by writing:\n${message.slice(0, 300)}`,
      {
        route: {
          type: "choice",
          instructions: "Which of these describes what the customer wants",
          criteria,
        },
      }
    );
    const choice = choiceOf(answers.route);
    if (!choice || choice.confidence < FLOW_START_CONFIDENCE) return null;
    if (choice.choice === "unclear") return greetingFlow ?? null;
    const match = /^flow_(\d+)$/.exec(choice.choice);
    return match ? candidates[Number(match[1])] ?? null : null;
  } catch (error) {
    console.warn("[flows] intent check failed", error);
    return null;
  }
}

type Referral = Infer<typeof adReferral>;

/**
 * Decides whether this message belongs to a manual flow. A button from a flow
 * is followed without a model; typed text in a waiting flow is matched, then
 * classified; a message outside any flow is checked against the triggers.
 * Anything the flow does not cover is handed back to the AI with its context.
 */
export async function routeFlow(
  env: FlowEnv,
  input: {
    message: string;
    replyId?: string;
    referral?: Referral;
    fresh: boolean;
  }
): Promise<FlowOutcome> {
  const tapped = parseReplyId(input.replyId);
  if (tapped) {
    const flow = await loadFlow(env, tapped.flowId);
    const node = flow ? nodeById(flow, tapped.nodeId) : undefined;
    if (flow && node) {
      const session = await env.ctx.runQuery(internal.flows.sessionFor, {
        conversationId: env.conversationId,
      });
      const state: State =
        session && session.flowId === flow._id
          ? { answers: session.answers, path: session.path }
          : { answers: [], path: [] };

      if (tapped.handle === STOP_HANDLE) {
        await finish(env);
        note(env, "flow_resume", { flow: flow.name }, { resumed: false });
        return {
          kind: "ai",
          paused: false,
          handoff: {
            fromBotName: `The "${flow.name}" flow`,
            reason: "The customer chose not to continue the flow.",
            summary: summaryOf(flow, state, "Acknowledge briefly and ask what else you can help with."),
          },
        };
      }
      if (tapped.handle === RESUME_HANDLE) {
        note(env, "flow_resume", { flow: flow.name }, { resumed: true });
        state.path = state.path.slice(0, -1);
        return await advance(env, flow, node.id, state, false);
      }
      const option = node.options?.find((item) => item.id === tapped.handle);
      note(env, "flow_choice", { flow: flow.name, step: stepName(node) }, { picked: option?.title ?? tapped.handle });
      return await advance(
        env,
        flow,
        nextNodeId(flow, node.id, tapped.handle),
        { ...state, answers: option ? remember(state.answers, node.field, option.title) : state.answers },
        false
      );
    }
  }

  const index = env.workspace.flowIndex ?? [];
  if (index.length === 0) return NONE;
  const session = await env.ctx.runQuery(internal.flows.sessionFor, {
    conversationId: env.conversationId,
  });
  const live = session && Date.now() - session.updatedAt < FLOW_FRESH_MS ? session : null;

  if (live?.status === "waiting") {
    const outcome = await answerWaiting(env, live, input.message);
    if (outcome) return outcome;
  }

  if (live?.status === "paused" && live.offeredAt) {
    const flow = await loadFlow(env, live.flowId);
    if (flow) {
      const said = normalise(input.message);
      if (said === normalise(flow.resume.yes || DEFAULT_RESUME.yes)) {
        note(env, "flow_resume", { flow: flow.name }, { resumed: true });
        return await advance(
          env,
          flow,
          live.nodeId,
          { answers: live.answers, path: live.path.slice(0, -1) },
          false
        );
      }
      if (said === normalise(flow.resume.no || DEFAULT_RESUME.no)) {
        await finish(env);
        return NONE;
      }
    }
  }

  if (input.referral) {
    const sourceId = input.referral.sourceId;
    const fromAd = index.find(
      (entry) =>
        entry.ads === "any" ||
        (entry.ads === "listed" && Boolean(sourceId) && (entry.adIds ?? []).includes(sourceId!))
    );
    const flow = fromAd ? await loadFlow(env, fromAd.flowId) : null;
    if (flow) return await begin(env, flow, "ad");
  }

  const byKeyword = index.find((entry) => matchesKeyword(input.message, entry.keywords));
  if (byKeyword) {
    const flow = await loadFlow(env, byKeyword.flowId);
    if (flow) return await begin(env, flow, "keyword");
  }

  if (!input.fresh || live?.status === "waiting") return NONE;

  const greetingFlow = index.find((entry) => entry.onGreeting);
  if (greetingFlow && isGreeting(input.message)) {
    const flow = await loadFlow(env, greetingFlow.flowId);
    if (flow) return await begin(env, flow, "greeting");
  }

  const byIntent = index.filter((entry) => entry.intent?.trim());
  const unclearFlow = greetingFlow && worthClassifying(input.message) ? greetingFlow : undefined;
  const picked = await pickByIntent(env, input.message, byIntent, unclearFlow);
  if (picked) {
    const flow = await loadFlow(env, picked.flowId);
    if (flow) return await begin(env, flow, picked.onGreeting && !picked.intent ? "greeting" : "intent");
  }
  return NONE;
}

/** The AI's start_flow tool: begin a flow by id, from its Start. */
export async function startFlowById(env: FlowEnv, flowId: Id<"flows">): Promise<FlowOutcome> {
  const flow = await loadFlow(env, flowId);
  if (!flow) return NONE;
  return await begin(env, flow, "ai");
}

export const offerResume = internalAction({
  args: {
    conversationId: v.id("conversations"),
    flowId: v.id("flows"),
    nodeId: v.string(),
    agentId: v.id("agents"),
  },
  handler: async (ctx, args) => {
    const session = await ctx.runQuery(internal.flows.sessionFor, {
      conversationId: args.conversationId,
    });
    if (
      !session ||
      session.status !== "paused" ||
      session.flowId !== args.flowId ||
      session.nodeId !== args.nodeId ||
      session.offeredAt
    ) {
      return;
    }
    const flow = await ctx.runQuery(internal.flows.load, { flowId: args.flowId });
    if (!flow || flow.status !== "active" || !flow.resume.enabled) return;
    const target = await ctx.runQuery(internal.flows.conversationTarget, {
      conversationId: args.conversationId,
    });
    if (!target || target.humanHandling) return;
    if (!(await ctx.runMutation(internal.flows.markOffered, { sessionId: session._id }))) return;

    const message: Outbound = {
      kind: "buttons",
      body: flow.resume.text?.trim() || DEFAULT_RESUME.text,
      buttons: [
        {
          id: replyIdFor(flow._id, args.nodeId, RESUME_HANDLE),
          title: flow.resume.yes?.trim() || DEFAULT_RESUME.yes,
        },
        {
          id: replyIdFor(flow._id, args.nodeId, STOP_HANDLE),
          title: flow.resume.no?.trim() || DEFAULT_RESUME.no,
        },
      ],
    };

    let wamid: string | undefined;
    if (!isInPage(target.channelType)) {
      if (!target.channelId || !target.externalId) return;
      const result = await sendOnChannel(ctx, target.channelType, {
        channelId: target.channelId,
        to: target.externalId,
        message,
        source: "agent",
        conversationId: args.conversationId,
      });
      if (!result.ok) {
        console.warn("[flows] resume offer not sent", result.error);
        return;
      }
      wamid = result.wamid;
    }
    await ctx.runMutation(internal.conversations.recordRichMessage, {
      workspaceId: flow.workspaceId,
      conversationId: args.conversationId,
      agentId: args.agentId,
      summary: summarise(message),
      payload: JSON.stringify(message),
      sent: !isInPage(target.channelType) ? { wamid } : undefined,
    });
  },
});
