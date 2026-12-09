/**
 * Flows — the button conversations drawn on the Build → Flows canvas.
 *
 * Platform team only. The console lets a company edit its own flows, so the
 * Convex functions accept any workspace login; these tools add the narrower
 * rule themselves, and are also left out of company connectors and Genie by
 * the `admin` flag in index.mjs.
 */

import { z } from "zod";
import { kvArg, workspaceArg } from "../args.mjs";
import { api, call } from "../convex.mjs";
import { findAgent, findRecordBook, pickByName } from "../lookup.mjs";
import { handler, ok } from "../results.mjs";
import { resolveWorkspace } from "../workspaces.mjs";

const COLUMN = 340;
const ROW = 220;

const shortId = () => Math.random().toString(36).slice(2, 8);

const edgesOf = (edges) =>
  edges.map((edge) => ({ source: edge.source, handle: edge.handle ?? "next", target: edge.target }));

async function requirePlatform() {
  const me = await call.query(api.authDb.me, {});
  if (me?.role !== "admin") {
    throw new Error("Flows over MCP are for the platform team. Companies edit them in Build → Flows.");
  }
}

async function findFlow(workspaceId, wanted) {
  const flows = await call.query(api.flows.list, { workspaceId });
  const byId = flows.find((flow) => flow._id === wanted);
  return byId ?? pickByName(flows, wanted, "flow", ["name"]);
}

const optionArg = z.object({
  id: z.string().describe("Short id, unique in the step. Edges leave the step through it."),
  title: z.string().describe("Up to 20 characters"),
  description: z.string().optional().describe("Shown only when the step has more than 3 options (a list)"),
});

const conditionArg = z.object({
  kind: z.enum(["field", "tag", "hours", "channel"]),
  field: z.string().optional().describe("For kind 'field': a contact field or a saved answer"),
  op: z.enum(["is_set", "not_set", "equals", "contains"]).optional(),
  value: z.string().optional().describe("Tag, channel type, or the value to compare"),
  days: z.array(z.number().int().min(0).max(6)).optional().describe("For 'hours': 0 = Sunday"),
  from: z.string().optional().describe("For 'hours': HH:MM in the workspace's time zone"),
  to: z.string().optional(),
});

const nodeArg = z.object({
  id: z.string().describe("Short id, unique in the flow"),
  type: z.enum(["start", "message", "ask", "condition", "action", "ai", "human", "flow", "end"]),
  label: z.string().optional().describe("Step name shown to the team"),
  text: z
    .string()
    .optional()
    .describe("Message, question, handover message or goodbye. Supports {{name}}, {{email}} and saved answers."),
  header: z.string().optional(),
  footer: z.string().optional(),
  options: z.array(optionArg).optional().describe("Message buttons: up to 3 as buttons, up to 10 as a list"),
  listButton: z.string().optional(),
  linkUrl: z.string().optional().describe("Message without options: a link button"),
  linkText: z.string().optional(),
  field: z
    .string()
    .optional()
    .describe("ask: where the answer is saved; message: where the tapped button is saved; action 'field': the field"),
  validate: z.enum(["text", "number", "email", "phone", "date"]).optional(),
  condition: conditionArg.optional(),
  action: z.enum(["tag", "field", "record"]).optional(),
  tag: z.string().optional(),
  value: z.string().optional().describe("action 'field': the value, placeholders allowed"),
  recordBook: z.string().optional().describe("action 'record': book name or id"),
  values: z.array(kvArg).optional().describe("action 'record': field key → value, placeholders allowed"),
  agent: z.string().optional().describe("ai: agent name or id. Omit for whoever has the conversation."),
  note: z.string().optional().describe("ai: what the agent should do next; human: reason for the team"),
  department: z.enum(["sales", "support", "accounts", "other"]).optional(),
  goToFlow: z.string().optional().describe("flow: the other flow's name or id"),
  x: z.number().optional().describe("Canvas position. Omit to lay the flow out automatically."),
  y: z.number().optional(),
});

const edgeArg = z.object({
  source: z.string().describe("Step id"),
  handle: z
    .string()
    .optional()
    .describe("Which exit: an option id, 'yes' or 'no' for a condition, or 'next' (the default)"),
  target: z.string().describe("Step id"),
});

const triggersArg = z.object({
  keywords: z.array(z.string()).optional().describe("Whole-word keywords that start the flow at any time"),
  intent: z
    .string()
    .optional()
    .describe("The requests the flow is for. Checked on a conversation's first message, and read by the AI"),
  onGreeting: z.boolean().optional().describe("Start on 'hi' or a vague opening, in place of the welcome menu"),
  aiCanStart: z.boolean().optional().describe("Give agents a tool to open the flow mid-conversation"),
  ads: z.enum(["none", "any", "listed"]).optional().describe("Start for click-to-WhatsApp ad arrivals"),
  adIds: z.array(z.string()).optional(),
});

const resumeArg = z.object({
  enabled: z.boolean().describe("Offer to continue after the AI answers something off the flow"),
  text: z.string().optional(),
  yes: z.string().optional(),
  no: z.string().optional(),
});

function layout(nodes, edges) {
  const start = nodes.find((node) => node.type === "start");
  const depth = new Map(start ? [[start.id, 0]] : []);
  const queue = start ? [start.id] : [];
  while (queue.length) {
    const id = queue.shift();
    for (const edge of edges.filter((item) => item.source === id)) {
      if (!depth.has(edge.target)) {
        depth.set(edge.target, depth.get(id) + 1);
        queue.push(edge.target);
      }
    }
  }
  const deepest = Math.max(0, ...depth.values());
  const rows = new Map();
  return nodes.map((node) => {
    if (typeof node.x === "number" && typeof node.y === "number") return node;
    const column = depth.get(node.id) ?? deepest + 1;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    return { ...node, x: column * COLUMN, y: row * ROW };
  });
}

async function toStored(workspaceId, nodes, edges) {
  const resolved = [];
  for (const { agent, recordBook, goToFlow, ...node } of nodes) {
    const stored = { ...node };
    if (agent) stored.agentId = (await findAgent(workspaceId, agent))._id;
    if (recordBook) stored.bookId = (await findRecordBook(workspaceId, recordBook))._id;
    if (goToFlow) stored.flowId = (await findFlow(workspaceId, goToFlow))._id;
    resolved.push(stored);
  }
  return {
    nodes: layout(resolved, edges),
    edges: edges.map((edge) => ({
      id: shortId(),
      source: edge.source,
      handle: edge.handle ?? "next",
      target: edge.target,
    })),
  };
}

function mergeTriggers(current, next) {
  if (!next) return current;
  const merged = { ...current };
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

async function saveAndReport(flow, patch) {
  const result = await call.mutation(api.flows.save, {
    flowId: flow._id,
    name: patch.name ?? flow.name,
    description: patch.description ?? flow.description,
    triggers: patch.triggers ?? flow.triggers,
    resume: patch.resume ?? flow.resume,
    nodes: patch.nodes ?? flow.nodes,
    edges: patch.edges ?? flow.edges,
  });
  return result.issues;
}

/** @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server */
export function register(server) {
  server.registerTool(
    "list_flows",
    {
      title: "List flows",
      description:
        "The workspace's button flows: name, whether each is on, how many steps it has and what starts it. Platform team only.",
      inputSchema: { ...workspaceArg },
      annotations: { readOnlyHint: true },
    },
    handler(async ({ workspace }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const flows = await call.query(api.flows.list, { workspaceId: found._id });
      return ok(
        flows.map((flow) => ({
          id: flow._id,
          name: flow.name,
          status: flow.status,
          steps: flow.steps,
          triggers: flow.triggers,
        }))
      );
    })
  );

  server.registerTool(
    "get_flow",
    {
      title: "Get flow",
      description:
        "One flow in full: its steps, the connections between them, triggers and the offer-to-continue settings. Read it before update_flow. Platform team only.",
      inputSchema: { ...workspaceArg, flow: z.string().describe("Flow name or id") },
      annotations: { readOnlyHint: true },
    },
    handler(async ({ workspace, flow }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const target = await findFlow(found._id, flow);
      const { flow: doc, agents, books, flows } = await call.query(api.flows.get, { flowId: target._id });
      return ok({
        id: doc._id,
        name: doc.name,
        description: doc.description ?? null,
        status: doc.status,
        triggers: doc.triggers,
        resume: doc.resume,
        nodes: doc.nodes,
        edges: edgesOf(doc.edges),
        names: {
          agents: agents.map((agent) => ({ id: agent._id, name: agent.name })),
          recordBooks: books.map((book) => ({ id: book._id, name: book.name, fields: book.fields })),
          flows: flows.map((other) => ({ id: other._id, name: other.name, status: other.status })),
        },
      });
    })
  );

  server.registerTool(
    "create_flow",
    {
      title: "Create flow",
      description:
        "Create a button flow, optionally with its whole graph. A flow needs exactly one 'start' step, connected to the first step; every message button needs an edge leaving through its option id; conditions leave through 'yes' and 'no'. Steps without x/y are laid out left to right. It is created off; pass activate to turn it on once it has nothing left to fix. Platform team only.",
      inputSchema: {
        ...workspaceArg,
        name: z.string(),
        description: z.string().optional().describe("Notes for the team"),
        nodes: z.array(nodeArg).optional().describe("Omit for a starter flow: Start → one welcome message"),
        edges: z.array(edgeArg).optional(),
        triggers: triggersArg.optional(),
        resume: resumeArg.optional(),
        activate: z.boolean().optional(),
      },
    },
    handler(async ({ workspace, name, description, nodes, edges, triggers, resume, activate }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const flowId = await call.mutation(api.flows.create, { workspaceId: found._id, name });
      const { flow } = await call.query(api.flows.get, { flowId });
      const graph = nodes ? await toStored(found._id, nodes, edges ?? []) : {};
      const issues = await saveAndReport(flow, {
        description,
        triggers: mergeTriggers(flow.triggers, triggers),
        resume: resume ?? flow.resume,
        ...graph,
      });
      if (activate && issues.length === 0) {
        await call.mutation(api.flows.setStatus, { flowId, status: "active" });
      }
      return ok({
        flowId,
        status: activate && issues.length === 0 ? "active" : "draft",
        issues: issues.map((issue) => issue.message),
      });
    })
  );

  server.registerTool(
    "update_flow",
    {
      title: "Update flow",
      description:
        "Change a flow. Anything omitted is kept. Passing nodes replaces every step, and passing edges replaces every connection, so send the whole graph from get_flow with your changes. Triggers merge field by field. A flow that is on must stay free of issues. Platform team only.",
      inputSchema: {
        ...workspaceArg,
        flow: z.string().describe("Flow name or id"),
        name: z.string().optional(),
        description: z.string().optional(),
        nodes: z.array(nodeArg).optional(),
        edges: z.array(edgeArg).optional(),
        triggers: triggersArg.optional(),
        resume: resumeArg.optional(),
      },
    },
    handler(async ({ workspace, flow, name, description, nodes, edges, triggers, resume }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const target = await findFlow(found._id, flow);
      const { flow: doc } = await call.query(api.flows.get, { flowId: target._id });
      const graph =
        nodes || edges
          ? await toStored(
              found._id,
              nodes ?? doc.nodes,
              edges ?? edgesOf(doc.edges)
            )
          : {};
      const issues = await saveAndReport(doc, {
        name,
        description,
        triggers: mergeTriggers(doc.triggers, triggers),
        resume,
        ...graph,
      });
      return ok({ updated: doc.name, issues: issues.map((issue) => issue.message) });
    })
  );

  server.registerTool(
    "set_flow_status",
    {
      title: "Turn a flow on or off",
      description:
        "Turn a flow on ('active') or off ('paused'). It cannot be turned on while it has issues — get_flow and update_flow show them. Platform team only.",
      inputSchema: {
        ...workspaceArg,
        flow: z.string().describe("Flow name or id"),
        status: z.enum(["active", "paused", "draft"]),
      },
    },
    handler(async ({ workspace, flow, status }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const target = await findFlow(found._id, flow);
      await call.mutation(api.flows.setStatus, { flowId: target._id, status });
      return ok(`${target.name} is now ${status === "active" ? "on" : status}.`);
    })
  );

  server.registerTool(
    "duplicate_flow",
    {
      title: "Duplicate flow",
      description: "Copy a flow as a new draft, without its attachments. Platform team only.",
      inputSchema: { ...workspaceArg, flow: z.string().describe("Flow name or id") },
    },
    handler(async ({ workspace, flow }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const target = await findFlow(found._id, flow);
      const flowId = await call.mutation(api.flows.duplicate, { flowId: target._id });
      return ok({ flowId, name: `${target.name} copy`, status: "draft" });
    })
  );

  server.registerTool(
    "delete_flow",
    {
      title: "Delete flow",
      description:
        "Delete a flow and its attachments. Customers part-way through it are answered by the AI from their next message. Cannot be undone — set_flow_status 'paused' keeps it. Platform team only.",
      inputSchema: { ...workspaceArg, flow: z.string().describe("Flow name or id") },
      annotations: { destructiveHint: true },
    },
    handler(async ({ workspace, flow }) => {
      await requirePlatform();
      const found = await resolveWorkspace(workspace);
      const target = await findFlow(found._id, flow);
      await call.mutation(api.flows.remove, { flowId: target._id });
      return ok(`Deleted ${target.name}.`);
    })
  );
}
