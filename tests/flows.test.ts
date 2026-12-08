import { describe, expect, test } from "bun:test";
import {
  checkFormat,
  fillPlaceholders,
  flowIssues,
  matchesKeyword,
  matchOption,
  nextNodeId,
  nodeOutbound,
  parseReplyId,
  replyIdFor,
  tidyGraph,
  withinHours,
  type FlowGraph,
  type FlowNode,
} from "../convex/lib/flows";

const options = [
  { id: "a1", title: "Buy a home" },
  { id: "b2", title: "Home loan" },
  { id: "c3", title: "Talk to us" },
];

const graph: FlowGraph = {
  nodes: [
    { id: "s", type: "start", x: 0, y: 0 },
    { id: "m", type: "message", x: 0, y: 0, text: "Hi {{name}}", options },
    { id: "e", type: "end", x: 0, y: 0 },
  ],
  edges: [
    { id: "1", source: "s", handle: "next", target: "m" },
    { id: "2", source: "m", handle: "a1", target: "e" },
    { id: "3", source: "m", handle: "b2", target: "e" },
    { id: "4", source: "m", handle: "c3", target: "e" },
  ],
};

describe("reply ids", () => {
  test("round-trip through a button id", () => {
    const id = replyIdFor("k57abc", "m", "a1");
    expect(parseReplyId(id)).toEqual({ flowId: "k57abc" as never, nodeId: "m", handle: "a1" });
  });

  test("ignore ids that are not a flow's", () => {
    expect(parseReplyId("Buy a home")).toBeNull();
    expect(parseReplyId(undefined)).toBeNull();
  });

  test("stay inside Telegram's 64-byte callback limit", () => {
    expect(replyIdFor("k57d8x9q2w3e4r5t6y7u8i9o0p1a2s3d", "abcdef", "~resume").length).toBeLessThanOrEqual(64);
  });
});

describe("matchOption", () => {
  test("matches a title regardless of case and punctuation", () => {
    expect(matchOption("home LOAN!", options)?.id).toBe("b2");
  });

  test("matches a number", () => {
    expect(matchOption("3", options)?.id).toBe("c3");
  });

  test("leaves anything else to the classifier", () => {
    expect(matchOption("what is the interest rate?", options)).toBeNull();
    expect(matchOption("7", options)).toBeNull();
  });
});

describe("flowIssues", () => {
  test("a connected flow is ready", () => {
    expect(flowIssues(graph)).toEqual([]);
  });

  test("a button that leads nowhere is reported on its step", () => {
    const broken = { ...graph, edges: graph.edges.filter((edge) => edge.handle !== "c3") };
    expect(flowIssues(broken)).toEqual([
      { nodeId: "m", message: 'The "Talk to us" button on "Message" leads nowhere.' },
    ]);
  });

  test("a flow without Start cannot go live", () => {
    expect(flowIssues({ nodes: [], edges: [] })[0].message).toContain("Start");
  });
});

describe("tidyGraph", () => {
  test("drops dangling and duplicate edges", () => {
    const tidy = tidyGraph({
      nodes: graph.nodes,
      edges: [
        ...graph.edges,
        { id: "5", source: "m", handle: "a1", target: "s" },
        { id: "6", source: "x", target: "m" },
      ],
    });
    expect(tidy.edges.map((edge) => edge.id)).toEqual(["1", "2", "3", "4"]);
    expect(nextNodeId(tidy, "m", "a1")).toBe("e");
  });
});

describe("nodeOutbound", () => {
  const ids = (handle: string) => `f.x.m.${handle}`;
  const fill = (text: string) => fillPlaceholders(text, { name: "Asha" });

  test("three options are reply buttons", () => {
    const [message] = nodeOutbound(graph.nodes[1], ids, fill, (key) => key);
    expect(message.kind).toBe("buttons");
    if (message.kind === "buttons") {
      expect(message.body).toBe("Hi Asha");
      expect(message.buttons[0]).toEqual({ id: "f.x.m.a1", title: "Buy a home" });
    }
  });

  test("more than three are a list, with the picture sent first", () => {
    const node: FlowNode = {
      id: "m",
      type: "message",
      x: 0,
      y: 0,
      text: "Pick one",
      imageKey: "flows/w/1",
      options: [...options, { id: "d4", title: "Other" }],
    };
    const sent = nodeOutbound(node, ids, fill, (key) => `https://cdn/${key}`);
    expect(sent.map((message) => message.kind)).toEqual(["media", "list"]);
  });
});

describe("triggers and answers", () => {
  test("keywords match whole words only", () => {
    expect(matchesKeyword("What is the PRICE?", ["price"])).toBe(true);
    expect(matchesKeyword("priceless", ["price"])).toBe(false);
    expect(matchesKeyword("home loan please", ["home loan"])).toBe(true);
  });

  test("formats are checked where they can be", () => {
    expect(checkFormat("asha@example.com", "email")).toBe(true);
    expect(checkFormat("not an email", "email")).toBe(false);
    expect(checkFormat("+91 98765 43210", "phone")).toBe(true);
    expect(checkFormat("anything", "text")).toBeNull();
  });

  test("business hours follow the workspace's time zone", () => {
    const mondayNoonIst = Date.UTC(2026, 11, 7, 6, 30);
    const rule = { kind: "hours" as const, days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" };
    expect(withinHours(rule, "Asia/Kolkata", mondayNoonIst)).toBe(true);
    expect(withinHours(rule, "America/New_York", mondayNoonIst)).toBe(false);
  });
});
