import type { Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type {
  flowCondition,
  flowEdge,
  flowMediaType,
  flowNode,
  flowNodeType,
  flowOption,
  flowResume,
  flowTriggers,
} from "../schema/flows";
import type { HeaderSpec, Outbound } from "./whatsappSend";

export type FlowNode = Infer<typeof flowNode>;
export type FlowEdge = Infer<typeof flowEdge>;
export type FlowNodeType = Infer<typeof flowNodeType>;
export type FlowOption = Infer<typeof flowOption>;
export type FlowCondition = Infer<typeof flowCondition>;
export type FlowTriggers = Infer<typeof flowTriggers>;
export type FlowResume = Infer<typeof flowResume>;
export type FlowMediaType = Infer<typeof flowMediaType>;

export const FLOW_MEDIA: Record<
  FlowMediaType,
  { label: string; accept: string; maxBytes: number; limit: string }
> = {
  image: { label: "Picture", accept: "image/jpeg,image/png", maxBytes: 5 * 1024 * 1024, limit: "5 MB" },
  video: { label: "Video", accept: "video/mp4,video/3gpp", maxBytes: 16 * 1024 * 1024, limit: "16 MB" },
  audio: {
    label: "Audio",
    accept: "audio/mpeg,audio/mp4,audio/aac,audio/amr,audio/ogg,.mp3,.m4a,.aac,.amr,.ogg",
    maxBytes: 16 * 1024 * 1024,
    limit: "16 MB",
  },
  document: {
    label: "Document",
    accept: ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv",
    maxBytes: 100 * 1024 * 1024,
    limit: "100 MB",
  },
  sticker: { label: "Sticker", accept: "image/webp", maxBytes: 500 * 1024, limit: "500 KB" },
};

export function mediaTypeOf(file: { type: string; name: string }): FlowMediaType {
  const type = file.type.toLowerCase();
  if (type === "image/webp") return "sticker";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/") || /\.(mp3|m4a|aac|amr|ogg|opus)$/i.test(file.name)) return "audio";
  return "document";
}

export type FlowGraph = { nodes: FlowNode[]; edges: FlowEdge[] };

export const FLOW_LIMITS = {
  name: 60,
  body: 1024,
  header: 60,
  footer: 60,
  title: 20,
  description: 72,
  listButton: 20,
  buttons: 3,
  options: 10,
  nodes: 80,
  keywords: 20,
  intent: 300,
  steps: 25,
} as const;

export const FLOW_FRESH_MS = 12 * 60 * 60 * 1000;
export const FLOW_MATCH_CONFIDENCE = 0.6;
export const FLOW_ANSWER_PROBABILITY = 0.5;
export const FLOW_START_CONFIDENCE = 0.7;
export const RESUME_DELAY_MS = 3000;

export const DEFAULT_RESUME = {
  text: "Would you like to continue where we left off?",
  yes: "Continue",
  no: "No thanks",
};

export const DEFAULT_TRIGGERS: FlowTriggers = {
  keywords: [],
  onGreeting: false,
  ads: "none",
  aiCanStart: true,
};

export const NODE_LABEL: Record<FlowNodeType, string> = {
  start: "Start",
  message: "Message",
  ask: "Question",
  condition: "Condition",
  action: "Action",
  ai: "Hand to AI",
  human: "Hand to team",
  flow: "Go to flow",
  end: "End",
};

export const RESUME_HANDLE = "~resume";
export const STOP_HANDLE = "~stop";

export function shortId(): string {
  return Math.random().toString(36).slice(2, 8);
}

export function replyIdFor(flowId: string, nodeId: string, handle: string): string {
  return `f.${flowId}.${nodeId}.${handle}`;
}

export function parseReplyId(
  id: string | undefined
): { flowId: Id<"flows">; nodeId: string; handle: string } | null {
  if (!id?.startsWith("f.")) return null;
  const [, flowId, nodeId, ...rest] = id.split(".");
  const handle = rest.join(".");
  if (!flowId || !nodeId || !handle) return null;
  return { flowId: flowId as Id<"flows">, nodeId, handle };
}

export function nodeById(graph: FlowGraph, nodeId: string): FlowNode | undefined {
  return graph.nodes.find((node) => node.id === nodeId);
}

export function startNode(graph: FlowGraph): FlowNode | undefined {
  return graph.nodes.find((node) => node.type === "start");
}

export function nextNodeId(
  graph: FlowGraph,
  nodeId: string,
  handle = "next"
): string | undefined {
  return graph.edges.find(
    (edge) => edge.source === nodeId && (edge.handle ?? "next") === handle
  )?.target;
}

/** The exits a node offers, in the order the builder draws them. */
export function handlesOf(node: FlowNode): Array<{ id: string; label: string }> {
  switch (node.type) {
    case "message":
      return node.options?.length
        ? node.options.map((option) => ({ id: option.id, label: option.title || "Option" }))
        : [{ id: "next", label: "Next" }];
    case "condition":
      return [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ];
    case "start":
    case "ask":
    case "action":
      return [{ id: "next", label: "Next" }];
    default:
      return [];
  }
}

export function waitsForCustomer(node: FlowNode): boolean {
  return node.type === "ask" || (node.type === "message" && Boolean(node.options?.length));
}

export function clip(text: string, max: number): string {
  const value = text.trim().replace(/\s+/g, " ");
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).trim();
}

export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\p{P}\p{S}\p{Extended_Pictographic}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tidyGraph(graph: FlowGraph): FlowGraph {
  const nodes = graph.nodes.slice(0, FLOW_LIMITS.nodes).map((node): FlowNode => {
    const options = node.options
      ?.map((option) => ({
        id: option.id,
        title: clip(option.title, FLOW_LIMITS.title),
        ...(option.description?.trim()
          ? { description: clip(option.description, FLOW_LIMITS.description) }
          : {}),
      }))
      .slice(0, FLOW_LIMITS.options);
    return {
      ...node,
      ...(node.text !== undefined ? { text: node.text.slice(0, FLOW_LIMITS.body) } : {}),
      ...(node.header !== undefined ? { header: clip(node.header, FLOW_LIMITS.header) } : {}),
      ...(node.footer !== undefined ? { footer: clip(node.footer, FLOW_LIMITS.footer) } : {}),
      ...(node.listButton !== undefined
        ? { listButton: clip(node.listButton, FLOW_LIMITS.listButton) }
        : {}),
      ...(options ? { options } : {}),
      ...(node.fileName !== undefined ? { fileName: node.fileName.trim().slice(0, 240) } : {}),
    };
  });
  const ids = new Set(nodes.map((node) => node.id));
  const seen = new Set<string>();
  const edges = graph.edges.filter((edge) => {
    const key = `${edge.source}|${edge.handle ?? "next"}`;
    if (!ids.has(edge.source) || !ids.has(edge.target) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { nodes, edges };
}

export type FlowIssue = { nodeId?: string; message: string };

/** What stops a flow from going live. An empty list means it can. */
export function flowIssues(graph: FlowGraph, selfId?: string): FlowIssue[] {
  const issues: FlowIssue[] = [];
  const starts = graph.nodes.filter((node) => node.type === "start");
  if (starts.length !== 1) issues.push({ message: "A flow needs exactly one Start." });
  const start = starts[0];
  if (start && !nextNodeId(graph, start.id)) {
    issues.push({ nodeId: start.id, message: "Connect Start to the first step." });
  }

  for (const node of graph.nodes) {
    const name = node.label || NODE_LABEL[node.type];
    if (node.type === "message") {
      if (!node.text?.trim() && !node.imageKey) {
        issues.push({ nodeId: node.id, message: `"${name}" has nothing to send.` });
      }
      const options = node.options ?? [];
      if (options.length > 0 && !node.text?.trim()) {
        issues.push({ nodeId: node.id, message: `"${name}" needs text above its buttons.` });
      }
      const titles = new Set<string>();
      for (const option of options) {
        const title = option.title.trim().toLowerCase();
        if (!title) issues.push({ nodeId: node.id, message: `"${name}" has a button with no title.` });
        else if (titles.has(title)) {
          issues.push({ nodeId: node.id, message: `"${name}" has two buttons called "${option.title}".` });
        }
        titles.add(title);
        if (!nextNodeId(graph, node.id, option.id)) {
          issues.push({
            nodeId: node.id,
            message: `The "${option.title || "untitled"}" button on "${name}" leads nowhere.`,
          });
        }
      }
      if (node.linkUrl && !/^https?:\/\//i.test(node.linkUrl.trim())) {
        issues.push({ nodeId: node.id, message: `"${name}" has a link that is not a web address.` });
      }
    }
    if (node.type === "ask") {
      if (!node.text?.trim()) issues.push({ nodeId: node.id, message: `"${name}" has no question.` });
      if (!node.field?.trim()) {
        issues.push({ nodeId: node.id, message: `"${name}" does not say where to save the answer.` });
      }
    }
    if (node.type === "condition" && !node.condition) {
      issues.push({ nodeId: node.id, message: `"${name}" has no rule.` });
    }
    if (node.type === "action") {
      if (node.action === "tag" && !node.tag?.trim()) {
        issues.push({ nodeId: node.id, message: `"${name}" has no tag.` });
      }
      if (node.action === "field" && (!node.field?.trim() || !node.value?.trim())) {
        issues.push({ nodeId: node.id, message: `"${name}" needs a field and a value.` });
      }
      if (node.action === "record" && !node.bookId) {
        issues.push({ nodeId: node.id, message: `"${name}" has no record book.` });
      }
      if (!node.action) issues.push({ nodeId: node.id, message: `"${name}" has no action.` });
    }
    if (node.type === "flow") {
      if (!node.flowId) issues.push({ nodeId: node.id, message: `"${name}" has no flow to go to.` });
      else if (node.flowId === selfId) {
        issues.push({ nodeId: node.id, message: `"${name}" goes to this same flow.` });
      }
    }
  }
  return issues;
}

export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const value = values[key.toLowerCase()];
    return value ?? "";
  });
}

export function nodeOutbound(
  node: FlowNode,
  replyId: (handle: string) => string,
  fill: (text: string) => string,
  mediaUrl: (key: string) => string
): Outbound[] {
  const body = fill(node.text ?? "").trim().slice(0, FLOW_LIMITS.body);
  const options = node.options ?? [];
  const kind = node.mediaType ?? "image";
  const link = node.imageKey ? mediaUrl(node.imageKey) : undefined;
  const filename = kind === "document" ? node.fileName?.trim() || undefined : undefined;
  const captioned = kind !== "audio" && kind !== "sticker";
  const media = (caption?: string): Outbound[] =>
    link
      ? [
          {
            kind: "media",
            media: kind,
            source: { link },
            ...(caption && captioned ? { caption } : {}),
            ...(filename ? { filename } : {}),
          },
        ]
      : [];
  const mediaHeader: HeaderSpec | undefined = !link
    ? undefined
    : kind === "document"
      ? { type: "document", media: { link }, ...(filename ? { filename } : {}) }
      : kind === "image" || kind === "video"
        ? { type: kind, media: { link } }
        : undefined;
  const lead = mediaHeader ? [] : media();

  if (node.type === "ask") {
    return body ? [{ kind: "text", body }] : [];
  }
  if (node.type === "end" || node.type === "human") {
    return body ? [{ kind: "text", body }] : [];
  }

  const footer = node.footer?.trim() || undefined;
  const textHeader = node.header?.trim()
    ? { type: "text" as const, text: fill(node.header) }
    : undefined;

  if (options.length > 0 && options.length <= FLOW_LIMITS.buttons) {
    const header = mediaHeader ?? textHeader;
    return [
      ...lead,
      {
        kind: "buttons",
        body,
        buttons: options.map((option) => ({ id: replyId(option.id), title: option.title })),
        ...(header ? { header } : {}),
        ...(footer ? { footer } : {}),
      },
    ];
  }

  if (options.length > FLOW_LIMITS.buttons) {
    const list: Outbound = {
      kind: "list",
      body,
      buttonText: node.listButton?.trim() || "See options",
      sections: [
        {
          title: clip(node.label || "Options", 24),
          rows: options.map((option) => ({
            id: replyId(option.id),
            title: option.title,
            ...(option.description ? { description: option.description } : {}),
          })),
        },
      ],
      ...(textHeader ? { header: textHeader } : {}),
      ...(footer ? { footer } : {}),
    };
    return [...media(), list];
  }

  if (node.linkUrl?.trim() && body) {
    const header = mediaHeader ?? textHeader;
    return [
      ...lead,
      {
        kind: "cta_url",
        body,
        displayText: clip(node.linkText?.trim() || "Open link", FLOW_LIMITS.title),
        url: node.linkUrl.trim(),
        ...(header ? { header } : {}),
        ...(footer ? { footer } : {}),
      },
    ];
  }

  if (link) {
    if (captioned) return media(body || undefined);
    return body ? [...media(), { kind: "text", body }] : media();
  }
  return body ? [{ kind: "text", body }] : [];
}

/** A typed reply that names a button without needing a model: its title, or its number. */
export function matchOption(text: string, options: FlowOption[]): FlowOption | null {
  const said = normalise(text);
  if (!said) return null;
  const exact = options.find((option) => normalise(option.title) === said);
  if (exact) return exact;
  const number = Number(said);
  if (Number.isInteger(number) && number >= 1 && number <= options.length) {
    return options[number - 1];
  }
  return null;
}

export function checkFormat(value: string, kind: FlowNode["validate"]): boolean | null {
  const text = value.trim();
  switch (kind) {
    case "number":
      return /^-?[\d,]+(\.\d+)?$/.test(text);
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
    case "phone":
      return /^\+?[\d\s()-]{7,20}$/.test(text);
    case "date":
      return Number.isNaN(Date.parse(text)) ? null : true;
    default:
      return null;
  }
}

export function matchesKeyword(message: string, keywords: string[]): boolean {
  const said = ` ${normalise(message)} `;
  return keywords.some((keyword) => {
    const word = normalise(keyword);
    return word.length > 0 && said.includes(` ${word} `);
  });
}

function minutesOf(time: string | undefined, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : fallback;
}

export function withinHours(condition: FlowCondition, timezone: string, now: number): boolean {
  let day = 0;
  let minutes = 0;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "UTC",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(now));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    minutes = Number(get("hour")) * 60 + Number(get("minute"));
  } catch {
    const date = new Date(now);
    day = date.getUTCDay();
    minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  }
  const days = condition.days?.length ? condition.days : [1, 2, 3, 4, 5, 6];
  if (!days.includes(day)) return false;
  const from = minutesOf(condition.from, 9 * 60);
  const to = minutesOf(condition.to, 18 * 60);
  return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

export function describeCondition(condition: FlowCondition | undefined): string {
  if (!condition) return "No rule yet";
  switch (condition.kind) {
    case "hours":
      return `Within ${condition.from ?? "09:00"}–${condition.to ?? "18:00"}`;
    case "tag":
      return `Contact tagged "${condition.value ?? ""}"`;
    case "channel":
      return `Channel is ${condition.value ?? "…"}`;
    case "field": {
      const op = condition.op ?? "is_set";
      const field = condition.field || "field";
      if (op === "is_set") return `${field} is filled in`;
      if (op === "not_set") return `${field} is empty`;
      return `${field} ${op === "equals" ? "is" : "contains"} "${condition.value ?? ""}"`;
    }
  }
}

export function starterGraph(): FlowGraph {
  const startId = shortId();
  const messageId = shortId();
  return {
    nodes: [
      { id: startId, type: "start", x: 0, y: 0 },
      {
        id: messageId,
        type: "message",
        x: 0,
        y: 140,
        label: "Welcome",
        text: "Hi {{name}}! How can we help you today?",
        options: [],
      },
    ],
    edges: [{ id: shortId(), source: startId, handle: "next", target: messageId }],
  };
}
