"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { useWorkspace } from "@/components/workspace-provider";
import { useAccess } from "@/components/use-access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowLeft01Icon,
  CheckmarkCircle02Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/errors";
import { putFile } from "@/lib/upload";
import {
  flowIssues,
  NODE_LABEL,
  shortId,
  type FlowEdge,
  type FlowNode,
  type FlowNodeType,
  type FlowResume,
  type FlowTriggers,
} from "@/convex/lib/flows";
import { NODE_META, nodeTypes, type StepNodeType } from "./flow-nodes";
import { NodeInspector, type InspectorContext } from "./node-inspector";
import { FlowSettingsDialog, type FlowSettings } from "./flow-settings";

type Draft = {
  name: string;
  description: string;
  triggers: FlowTriggers;
  resume: FlowResume;
  nodes: FlowNode[];
  edges: FlowEdge[];
};

const PALETTE: FlowNodeType[] = ["message", "ask", "condition", "action", "ai", "human", "flow", "end"];
const DRAG_TYPE = "application/x-flow-step";

function draftFrom(flow: Doc<"flows">): Draft {
  return {
    name: flow.name,
    description: flow.description ?? "",
    triggers: flow.triggers,
    resume: flow.resume,
    nodes: flow.nodes,
    edges: flow.edges,
  };
}

function newNode(type: FlowNodeType, x: number, y: number): FlowNode {
  const base = { id: shortId(), type, x: Math.round(x), y: Math.round(y) };
  switch (type) {
    case "message":
      return { ...base, text: "", options: [] };
    case "ask":
      return { ...base, text: "", validate: "text" };
    case "condition":
      return { ...base, condition: { kind: "hours" } };
    case "action":
      return { ...base, action: "tag" };
    case "human":
      return { ...base, department: "support" };
    default:
      return base;
  }
}

function FitOnce() {
  const { fitView } = useReactFlow();
  const ready = useNodesInitialized();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    void fitView({ padding: 0.25, maxZoom: 1 });
  }, [ready, fitView]);
  return null;
}

function Builder({ flowId }: { flowId: Id<"flows"> }) {
  const workspace = useWorkspace();
  const access = useAccess();
  const readOnly = !access.canEdit("build");
  const data = useCachedQuery(api.flows.get, { flowId });
  const saveFlow = useMutation(api.flows.save);
  const setStatus = useMutation(api.flows.setStatus);
  const uploadUrl = useMutation(api.flows.generateUploadUrl);
  const { screenToFlowPosition } = useReactFlow();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [localMedia, setLocalMedia] = useState<Record<string, string>>({});
  const canvas = useRef<HTMLDivElement>(null);

  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  if (data && !dirty && data.flow.updatedAt !== syncedAt) {
    setSyncedAt(data.flow.updatedAt);
    setDraft(draftFrom(data.flow));
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = useCallback((update: (prev: Draft) => Draft) => {
    setDraft((prev) => (prev ? update(prev) : prev));
    setDirty(true);
  }, []);

  const issues = useMemo(() => (draft ? flowIssues(draft, flowId) : []), [draft, flowId]);
  const issuesByNode = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const issue of issues) {
      if (issue.nodeId) (map[issue.nodeId] ??= []).push(issue.message);
    }
    return map;
  }, [issues]);

  const mediaUrl = useCallback(
    (key: string) => localMedia[key] ?? data?.media[key],
    [localMedia, data]
  );

  const extraFor = useCallback(
    (node: FlowNode): string | undefined => {
      if (!data) return undefined;
      if (node.type === "ai" && node.agentId) return data.agents.find((a) => a._id === node.agentId)?.name;
      if (node.type === "action" && node.bookId) return data.books.find((b) => b._id === node.bookId)?.name;
      if (node.type === "flow" && node.flowId) return data.flows.find((f) => f._id === node.flowId)?.name;
      return undefined;
    },
    [data]
  );

  const [rfNodes, setRfNodes, onRfNodesChange] = useNodesState<StepNodeType>([]);

  useEffect(() => {
    if (!draft) return;
    setRfNodes((prev) =>
      draft.nodes.map((node) => {
        const old = prev.find((item) => item.id === node.id);
        return {
          ...(old ?? {}),
          id: node.id,
          type: "step" as const,
          position: old?.dragging ? old.position : { x: node.x, y: node.y },
          selected: node.id === selectedId,
          deletable: !readOnly && node.type !== "start",
          data: {
            node,
            issues: issuesByNode[node.id] ?? [],
            media: node.imageKey
              ? { url: mediaUrl(node.imageKey), type: node.mediaType ?? "image", name: node.fileName }
              : undefined,
            extra: extraFor(node),
          },
        };
      })
    );
  }, [draft, selectedId, issuesByNode, mediaUrl, extraFor, readOnly, setRfNodes]);

  const rfEdges = useMemo<Edge[]>(
    () =>
      (draft?.edges ?? []).map((edge) => ({
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.handle ?? "next",
        target: edge.target,
        type: "smoothstep",
        selected: edge.id === selectedEdge,
        deletable: !readOnly,
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
        style: { strokeWidth: 1.75 },
      })),
    [draft, selectedEdge, readOnly]
  );

  const removeNodes = useCallback(
    (ids: string[]) => {
      change((prev) => {
        const removable = new Set(
          prev.nodes.filter((node) => ids.includes(node.id) && node.type !== "start").map((node) => node.id)
        );
        return {
          ...prev,
          nodes: prev.nodes.filter((node) => !removable.has(node.id)),
          edges: prev.edges.filter((edge) => !removable.has(edge.source) && !removable.has(edge.target)),
        };
      });
      setSelectedId((current) => (current && ids.includes(current) ? null : current));
    },
    [change]
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<StepNodeType>[]) => {
      onRfNodesChange(changes.filter((item) => item.type !== "remove" && item.type !== "select"));
      const removed = changes.flatMap((item) => (item.type === "remove" ? [item.id] : []));
      if (removed.length && !readOnly) removeNodes(removed);
      for (const item of changes) {
        if (item.type === "position" && item.dragging === false && item.position) {
          const { x, y } = item.position;
          change((prev) => ({
            ...prev,
            nodes: prev.nodes.map((node) =>
              node.id === item.id ? { ...node, x: Math.round(x), y: Math.round(y) } : node
            ),
          }));
        }
      }
    },
    [onRfNodesChange, removeNodes, change, readOnly]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = changes.flatMap((item) => (item.type === "remove" ? [item.id] : []));
      if (removed.length && !readOnly) {
        change((prev) => ({ ...prev, edges: prev.edges.filter((edge) => !removed.includes(edge.id)) }));
      }
      for (const item of changes) {
        if (item.type === "select") setSelectedEdge(item.selected ? item.id : null);
      }
    },
    [change, readOnly]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (readOnly || !connection.source || !connection.target) return;
      if (connection.source === connection.target) return;
      const handle = connection.sourceHandle ?? "next";
      change((prev) => ({
        ...prev,
        edges: [
          ...prev.edges.filter(
            (edge) => !(edge.source === connection.source && (edge.handle ?? "next") === handle)
          ),
          { id: shortId(), source: connection.source, handle, target: connection.target },
        ],
      }));
    },
    [change, readOnly]
  );

  const addNode = useCallback(
    (type: FlowNodeType, position?: { x: number; y: number }) => {
      let at = position;
      if (!at) {
        const box = canvas.current?.getBoundingClientRect();
        at = box
          ? screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
          : { x: 0, y: 0 };
        at = { x: at.x - 128 + Math.random() * 40, y: at.y - 60 + Math.random() * 40 };
      }
      const node = newNode(type, at.x, at.y);
      change((prev) => ({ ...prev, nodes: [...prev.nodes, node] }));
      setSelectedId(node.id);
    },
    [change, screenToFlowPosition]
  );

  const upload = useCallback(
    async (file: File) => {
      const key = await putFile(await uploadUrl({ workspaceId: workspace._id }), file);
      setLocalMedia((prev) => ({ ...prev, [key]: URL.createObjectURL(file) }));
      return key;
    },
    [uploadUrl, workspace._id]
  );

  const persist = useCallback(async () => {
    if (!draft) return false;
    setSaving(true);
    try {
      await saveFlow({
        flowId,
        name: draft.name,
        description: draft.description || undefined,
        triggers: draft.triggers,
        resume: draft.resume,
        nodes: draft.nodes,
        edges: draft.edges,
      });
      setDirty(false);
      return true;
    } catch (error) {
      toast.add({ title: friendlyError(error), type: "error" });
      return false;
    } finally {
      setSaving(false);
    }
  }, [draft, flowId, saveFlow]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (dirty && !readOnly) void persist().then((ok) => ok && toast.add({ title: "Flow saved", type: "success" }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, readOnly, persist]);

  const toggle = async (on: boolean) => {
    if (on && issues.length) {
      toast.add({ title: issues[0].message, type: "error" });
      if (issues[0].nodeId) setSelectedId(issues[0].nodeId);
      return;
    }
    if (dirty && !(await persist())) return;
    try {
      await setStatus({ flowId, status: on ? "active" : "paused" });
      toast.add({ title: on ? "The flow is on" : "The flow is off", type: "success" });
    } catch (error) {
      toast.add({ title: friendlyError(error), type: "error" });
    }
  };

  if (data === undefined || !draft) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const status = data.flow.status;
  const selected = draft.nodes.find((node) => node.id === selectedId) ?? null;
  const context: InspectorContext = {
    agents: data.agents,
    books: data.books,
    flows: data.flows,
    mediaUrl,
    upload,
  };
  const settings: FlowSettings = {
    description: draft.description,
    triggers: draft.triggers,
    resume: draft.resume,
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Back to flows"
          render={<Link href={`/w/${workspace.slug}/flows`} />}
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} />
        </Button>
        <Input
          aria-label="Flow name"
          value={draft.name}
          maxLength={60}
          disabled={readOnly}
          className="h-8 w-64 border-transparent font-medium shadow-none hover:border-input focus-visible:border-input"
          onChange={(event) => {
            const name = event.target.value;
            change((prev) => ({ ...prev, name }));
          }}
        />
        <Badge variant={status === "active" ? "default" : status === "draft" ? "secondary" : "ghost"}>
          {status === "active" ? "On" : status === "draft" ? "Draft" : "Off"}
        </Badge>
        {issues.length ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() => {
              const target = issues.find((issue) => issue.nodeId);
              if (target?.nodeId) setSelectedId(target.nodeId);
              else toast.add({ title: issues[0].message, type: "error" });
            }}
          >
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
            {issues.length} to fix
          </Button>
        ) : (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} className="size-3.5 text-emerald-600" />
            Ready
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>
            <HugeiconsIcon icon={Settings02Icon} strokeWidth={2} /> Triggers
          </Button>
          {readOnly ? null : (
            <>
              <Button
                size="sm"
                disabled={!dirty || saving}
                onClick={() => void persist().then((ok) => ok && toast.add({ title: "Flow saved", type: "success" }))}
              >
                {saving ? <Spinner /> : null}
                {dirty ? "Save" : "Saved"}
              </Button>
              <label className="flex items-center gap-2 pl-1 text-sm">
                <Switch checked={status === "active"} onCheckedChange={(on) => void toggle(on)} />
                {status === "active" ? "On" : "Off"}
              </label>
            </>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {readOnly ? null : (
          <aside className="flex w-52 shrink-0 flex-col gap-1.5 overflow-y-auto border-r bg-card p-3">
            <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
              Drag a step onto the canvas
            </p>
            {PALETTE.map((type) => {
              const meta = NODE_META[type];
              return (
                <button
                  key={type}
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, type);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={() => addNode(type)}
                  className="flex cursor-grab items-center gap-2 rounded-lg border bg-background p-2 text-left transition-colors hover:border-primary/50 hover:bg-muted/50 active:cursor-grabbing"
                >
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-md", meta.tile)}>
                    <HugeiconsIcon icon={meta.icon} strokeWidth={2} className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{NODE_LABEL[type]}</span>
                    <span className="block text-[11px] leading-tight text-muted-foreground">{meta.hint}</span>
                  </span>
                </button>
              );
            })}
          </aside>
        )}

        <div
          ref={canvas}
          className="relative min-h-0 min-w-0 flex-1 bg-muted/20"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes(DRAG_TYPE)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }
          }}
          onDrop={(event) => {
            const type = event.dataTransfer.getData(DRAG_TYPE) as FlowNodeType;
            if (!type || !PALETTE.includes(type)) return;
            event.preventDefault();
            const at = screenToFlowPosition({ x: event.clientX, y: event.clientY });
            addNode(type, { x: at.x - 128, y: at.y - 30 });
          }}
        >
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_event, node) => {
              setSelectedId(node.id);
              setSelectedEdge(null);
            }}
            onPaneClick={() => {
              setSelectedId(null);
              setSelectedEdge(null);
            }}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
            colorMode="light"
            minZoom={0.2}
            maxZoom={1.5}
            proOptions={{ hideAttribution: true }}
          >
            <FitOnce />
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="var(--border)" />
            <Controls
              showInteractive={false}
              position="bottom-right"
              className="overflow-hidden rounded-lg border bg-card shadow-sm [&>button]:border-b [&>button]:bg-card [&>button:last-child]:border-b-0 [&>button:hover]:bg-muted"
            />
            {!selected ? (
              <Panel position="top-right">
                <div className="max-w-64 rounded-lg border bg-card/95 p-3 text-xs text-muted-foreground shadow-sm">
                  Click a step to edit it. Drag from a dot on the right of a step to the step it
                  leads to. Anything a customer types that the flow does not cover goes to your AI
                  agent, with what they chose so far.
                </div>
              </Panel>
            ) : null}
          </ReactFlow>
        </div>

        {selected ? (
          <NodeInspector
            key={selected.id}
            node={selected}
            issues={issuesByNode[selected.id] ?? []}
            context={context}
            readOnly={readOnly}
            onClose={() => setSelectedId(null)}
            onDelete={() => removeNodes([selected.id])}
            onChange={(next) =>
              change((prev) => ({
                ...prev,
                nodes: prev.nodes.map((node) => (node.id === next.id ? next : node)),
                edges:
                  next.type === "message"
                    ? prev.edges.filter(
                        (edge) =>
                          edge.source !== next.id ||
                          ((next.options?.length ?? 0) === 0
                            ? (edge.handle ?? "next") === "next"
                            : next.options!.some((option) => option.id === edge.handle))
                      )
                    : prev.edges,
              }))
            }
          />
        ) : null}
      </div>

      <FlowSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        value={settings}
        readOnly={readOnly}
        onApply={(next) =>
          change((prev) => ({
            ...prev,
            description: next.description,
            triggers: next.triggers,
            resume: next.resume,
          }))
        }
      />
    </div>
  );
}

export function FlowBuilder({ flowId }: { flowId: Id<"flows"> }) {
  return (
    <ReactFlowProvider>
      <Builder flowId={flowId} />
    </ReactFlowProvider>
  );
}
