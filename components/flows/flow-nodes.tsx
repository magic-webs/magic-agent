"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  AiChat02Icon,
  File02Icon,
  Flag02Icon,
  FlowConnectionIcon,
  GitBranchIcon,
  MessageMultiple01Icon,
  MessageQuestionIcon,
  MusicNote01Icon,
  PlayIcon,
  Tag01Icon,
  UserSwitchIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import {
  describeCondition,
  handlesOf,
  NODE_LABEL,
  FLOW_MEDIA,
  type FlowMediaType,
  type FlowNode,
  type FlowNodeType,
} from "@/convex/lib/flows";

export const NODE_META: Record<
  FlowNodeType,
  { icon: IconSvgElement; tile: string; hint: string }
> = {
  start: { icon: PlayIcon, tile: "bg-emerald-500/15 text-emerald-700", hint: "Where the flow begins" },
  message: {
    icon: MessageMultiple01Icon,
    tile: "bg-sky-500/15 text-sky-700",
    hint: "Text, media, buttons or a list",
  },
  ask: {
    icon: MessageQuestionIcon,
    tile: "bg-violet-500/15 text-violet-700",
    hint: "Ask for a typed answer and save it",
  },
  condition: {
    icon: GitBranchIcon,
    tile: "bg-amber-500/15 text-amber-700",
    hint: "Branch on hours, a tag or an answer",
  },
  action: {
    icon: Tag01Icon,
    tile: "bg-teal-500/15 text-teal-700",
    hint: "Tag the contact, save a field or file a record",
  },
  ai: { icon: AiChat02Icon, tile: "bg-primary/15 text-primary", hint: "Let an AI agent take over" },
  human: {
    icon: UserSwitchIcon,
    tile: "bg-rose-500/15 text-rose-700",
    hint: "Escalate to a person on your team",
  },
  flow: {
    icon: FlowConnectionIcon,
    tile: "bg-indigo-500/15 text-indigo-700",
    hint: "Continue in another flow",
  },
  end: { icon: Flag02Icon, tile: "bg-muted text-muted-foreground", hint: "Finish, with an optional goodbye" },
};

export type StepData = {
  node: FlowNode;
  issues: string[];
  media?: { url?: string; type: FlowMediaType; name?: string };
  extra?: string;
};

export type StepNodeType = Node<StepData, "step">;

function MediaPreview({ url, type, name }: NonNullable<StepData["media"]>) {
  if (url && (type === "image" || type === "sticker")) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        className={cn("h-24 w-full rounded-md", type === "sticker" ? "object-contain" : "object-cover")}
      />
    );
  }
  if (url && type === "video") {
    return <video src={url} muted preload="metadata" className="h-24 w-full rounded-md bg-black object-cover" />;
  }
  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1.5 text-xs">
      <HugeiconsIcon
        icon={type === "audio" ? MusicNote01Icon : File02Icon}
        strokeWidth={2}
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="truncate">{name || FLOW_MEDIA[type].label}</span>
    </div>
  );
}

const handleClass =
  "!size-3 !rounded-full !border-2 !border-background !bg-muted-foreground/70 hover:!bg-primary";

function preview(node: FlowNode, extra?: string): string {
  switch (node.type) {
    case "start":
      return "Runs when one of the flow's triggers fires";
    case "condition":
      return describeCondition(node.condition);
    case "action":
      if (node.action === "tag") return `Tag the contact "${node.tag ?? ""}"`;
      if (node.action === "field") return `Save ${node.field || "a field"} = ${node.value ?? ""}`;
      if (node.action === "record") return extra ? `File a record in ${extra}` : "File a record";
      return "Choose an action";
    case "ai":
      return extra ? `Hand to ${extra}` : "Hand to whoever has the conversation";
    case "flow":
      return extra ? `Go to "${extra}"` : "Choose a flow";
    case "human":
      return node.text?.trim() || `Escalate to ${node.department ?? "support"}`;
    default:
      return node.text?.trim() || (node.type === "end" ? "Ends quietly" : "Nothing to send yet");
  }
}

export function StepNode({ data, selected }: NodeProps<StepNodeType>) {
  const { node, issues, media, extra } = data;
  const meta = NODE_META[node.type];
  const handles = handlesOf(node);
  const options = node.type === "message" ? node.options ?? [] : [];

  return (
    <div
      className={cn(
        "w-64 rounded-xl border bg-card text-left shadow-sm transition-shadow",
        selected && "ring-2 ring-primary",
        issues.length > 0 && "border-destructive/60"
      )}
    >
      {node.type !== "start" ? (
        <Handle type="target" position={Position.Left} className={handleClass} />
      ) : null}

      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg", meta.tile)}>
          <HugeiconsIcon icon={meta.icon} strokeWidth={2} className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{node.label?.trim() || NODE_LABEL[node.type]}</p>
          {node.label?.trim() ? (
            <p className="text-[11px] text-muted-foreground">{NODE_LABEL[node.type]}</p>
          ) : null}
        </div>
        {issues.length > 0 ? (
          <span
            title={issues.join("\n")}
            className="flex size-5 items-center justify-center rounded-full bg-destructive text-[11px] font-semibold text-white"
          >
            {issues.length}
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 px-3 py-2">
        {media ? <MediaPreview {...media} /> : null}
        <p className="line-clamp-3 text-xs whitespace-pre-line text-muted-foreground">
          {preview(node, extra)}
        </p>
      </div>

      {options.length > 0 ? (
        <div className="flex flex-col gap-1 px-3 pb-3">
          {options.map((option) => (
            <div
              key={option.id}
              className="relative rounded-md border bg-muted/40 px-2 py-1 text-center text-xs font-medium text-primary"
            >
              {option.title || "Untitled"}
              <Handle
                id={option.id}
                type="source"
                position={Position.Right}
                className={cn(handleClass, "!-right-[18px]")}
              />
            </div>
          ))}
        </div>
      ) : node.type === "condition" ? (
        <div className="flex flex-col gap-1 px-3 pb-3">
          {handles.map((handle) => (
            <div
              key={handle.id}
              className={cn(
                "relative rounded-md px-2 py-1 text-right text-xs font-medium",
                handle.id === "yes" ? "bg-emerald-500/10 text-emerald-700" : "bg-rose-500/10 text-rose-700"
              )}
            >
              {handle.label}
              <Handle
                id={handle.id}
                type="source"
                position={Position.Right}
                className={cn(handleClass, "!-right-[18px]")}
              />
            </div>
          ))}
        </div>
      ) : handles.length > 0 ? (
        <Handle id="next" type="source" position={Position.Right} className={handleClass} />
      ) : null}
    </div>
  );
}

export const nodeTypes = { step: StepNode };
