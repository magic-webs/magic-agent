"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { friendlyError } from "@/lib/errors";
import { toast } from "@/components/ui/toast";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const DEFAULT_FILTERS = {
  status: "any",
  agent: "all",
  channel: "all",
  assignee: "all",
  stage: "all",
  tag: "all",
  activity: "any",
  bots: "all",
};
export type Filters = typeof DEFAULT_FILTERS;
export type FilterKey = keyof Filters;
export const FILTER_KEYS = Object.keys(DEFAULT_FILTERS) as FilterKey[];

export type SavedTab = {
  _id: Id<"inboxTabs">;
  name: string;
  filters: Partial<Filters>;
};

type Option = { value: string; label: string };

export const ACTIVITY_OPTIONS: Option[] = [
  { value: "any", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

const STATUS_OPTIONS: Option[] = [
  { value: "any", label: "Any status" },
  { value: "open", label: "Open" },
  { value: "escalated", label: "Escalated" },
  { value: "unread", label: "Waiting for a reply" },
  { value: "closed", label: "Resolved" },
];

const BOTS_OPTIONS: Option[] = [
  { value: "all", label: "Include bots" },
  { value: "hide", label: "Hide bots" },
  { value: "only", label: "Only bots" },
];

const CHANNEL_KIND_OPTIONS: Option[] = [
  { value: "whatsapp", label: "Any WhatsApp number" },
  { value: "web", label: "Website widget" },
  { value: "instagram", label: "Any Instagram account" },
  { value: "messenger", label: "Any Facebook Page" },
  { value: "rcs", label: "Any RCS sender" },
  { value: "telegram", label: "Any Telegram bot" },
];

export function compactFilters(filters: Filters): Partial<Filters> {
  return Object.fromEntries(
    FILTER_KEYS.filter((key) => filters[key] !== DEFAULT_FILTERS[key]).map((key) => [key, filters[key]])
  );
}

export function InboxTabDialog({
  open,
  onOpenChange,
  workspaceId,
  editing,
  initial,
  onSaved,
  agents,
  channels,
  team,
  myMemberId,
  stages,
  tags,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: Id<"workspaces">;
  editing: SavedTab | null;
  initial: Filters;
  onSaved: (filters: Filters) => void;
  agents: { _id: string; botName: string }[];
  channels: { _id: string; name: string; phone: string | null }[];
  team: { _id: string; name: string }[];
  myMemberId?: string;
  stages: { _id: string; name: string }[];
  tags: { _id: string; name: string }[];
}) {
  const createTab = useMutation(api.inboxTabs.create);
  const updateTab = useMutation(api.inboxTabs.update);
  const [name, setName] = useState(editing?.name ?? "");
  const [draft, setDraft] = useState<Filters>(
    editing ? { ...DEFAULT_FILTERS, ...editing.filters } : initial
  );
  const [saving, setSaving] = useState(false);

  const set = (key: FilterKey) => (value: string) => setDraft((prev) => ({ ...prev, [key]: value }));
  const fields: { key: FilterKey; label: string; options: Option[] }[] = [
    { key: "status", label: "Status", options: STATUS_OPTIONS },
    {
      key: "assignee",
      label: "Assigned to",
      options: [
        { value: "all", label: "Anyone or nobody" },
        ...(myMemberId ? [{ value: "me", label: "Me" }] : []),
        { value: "assigned", label: "Anyone on the team" },
        { value: "unassigned", label: "Nobody" },
        ...team
          .filter((member) => member._id !== myMemberId)
          .map((member) => ({ value: member._id, label: member.name })),
      ],
    },
    {
      key: "channel",
      label: "Channel",
      options: [
        { value: "all", label: "Every channel" },
        ...CHANNEL_KIND_OPTIONS,
        ...channels.map((channel) => ({
          value: channel._id,
          label: channel.phone ? `${channel.name} · ${channel.phone}` : channel.name,
        })),
      ],
    },
    {
      key: "agent",
      label: "Agent",
      options: [
        { value: "all", label: "All agents" },
        ...agents.map((agent) => ({ value: agent._id, label: agent.botName })),
      ],
    },
    {
      key: "stage",
      label: "Lead stage",
      options: [
        { value: "all", label: "Any stage" },
        ...stages.map((stage) => ({ value: stage._id, label: stage.name })),
      ],
    },
    {
      key: "tag",
      label: "Tag",
      options: [
        { value: "all", label: tags.length ? "Any tag" : "No tags yet" },
        ...tags.map((tag) => ({ value: tag._id, label: tag.name })),
      ],
    },
    { key: "activity", label: "Last message", options: ACTIVITY_OPTIONS },
    { key: "bots", label: "Bots", options: BOTS_OPTIONS },
  ];

  const picked = Object.keys(compactFilters(draft)).length > 0;

  const save = async () => {
    if (saving || !name.trim() || !picked) return;
    setSaving(true);
    try {
      const filters = compactFilters(draft);
      if (editing) await updateTab({ tabId: editing._id, name, filters });
      else await createTab({ workspaceId, name, filters });
      toast.add({ title: editing ? "Tab saved" : "Tab added", type: "success" });
      onSaved(draft);
      onOpenChange(false);
    } catch (error) {
      toast.add({ title: "Could not save the tab", description: friendlyError(error), type: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit tab" : "Add a tab"}</DialogTitle>
          <DialogDescription>
            Save a set of filters as a tab. It sits on your tab bar and opens the list with these filters in one click.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tab-name">Tab name</Label>
            <Input
              id="tab-name"
              value={name}
              maxLength={40}
              placeholder="e.g. My hot leads"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") save();
              }}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((field) => (
              <div key={field.key} className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`tab-${field.key}`} className="text-xs">
                  {field.label}
                </Label>
                <SelectField
                  id={`tab-${field.key}`}
                  size="sm"
                  value={draft[field.key]}
                  onValueChange={set(field.key)}
                  options={field.options}
                />
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          {picked ? null : (
            <p className="mr-auto self-center text-xs text-muted-foreground">Pick at least one filter.</p>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving || !name.trim() || !picked} onClick={save}>
            {saving ? <Spinner /> : null}
            {editing ? "Save tab" : "Add tab"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
