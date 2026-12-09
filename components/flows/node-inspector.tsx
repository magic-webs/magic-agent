"use client";

import { useRef, useState } from "react";
import type { Id } from "@/convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { SelectField } from "@/components/select-field";
import { toast } from "@/components/ui/toast";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Attachment01Icon,
  Delete02Icon,
  File02Icon,
  MusicNote01Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import {
  FLOW_LIMITS,
  FLOW_MEDIA,
  mediaTypeOf,
  NODE_LABEL,
  shortId,
  type FlowCondition,
  type FlowNode,
} from "@/convex/lib/flows";
import { NODE_META } from "./flow-nodes";

export type InspectorContext = {
  agents: Array<{ _id: Id<"agents">; name: string; kind: string; status: string }>;
  books: Array<{ _id: Id<"recordBooks">; name: string; fields: Array<{ key: string; label: string }> }>;
  flows: Array<{ _id: Id<"flows">; name: string; status: string }>;
  mediaUrl: (key: string) => string | undefined;
  upload: (file: File) => Promise<string>;
};

const CONTACT_FIELDS = [
  { value: "name", label: "Name" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "company", label: "Company" },
  { value: "birthday", label: "Birthday" },
];

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const CHANNELS = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "web", label: "Web chat" },
  { value: "instagram", label: "Instagram" },
  { value: "messenger", label: "Messenger" },
  { value: "telegram", label: "Telegram" },
  { value: "rcs", label: "RCS" },
];

function Field({
  label,
  hint,
  children,
  counter,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  counter?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label className="text-xs font-medium">{label}</Label>
        {counter ? <span className="text-[11px] text-muted-foreground tabular-nums">{counter}</span> : null}
      </div>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function FieldPicker({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const known = CONTACT_FIELDS.some((field) => field.value === value);
  const [custom, setCustom] = useState(!known && value !== "");
  return (
    <div className="flex flex-col gap-1.5">
      <SelectField
        aria-label="Field"
        value={custom ? "__custom" : value}
        placeholder="Choose a field"
        onValueChange={(next) => {
          if (next === "__custom") {
            setCustom(true);
            onChange("");
          } else {
            setCustom(false);
            onChange(next);
          }
        }}
        options={[...CONTACT_FIELDS, { value: "__custom", label: "Another field…" }]}
      />
      {custom ? (
        <Input
          value={value}
          placeholder={placeholder ?? "budget, city, preferred_date"}
          onChange={(event) =>
            onChange(event.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 40))
          }
        />
      ) : null}
    </div>
  );
}

type MediaValue = Pick<FlowNode, "imageKey" | "mediaType" | "fileName">;

const MEDIA_ACCEPT = Object.values(FLOW_MEDIA)
  .map((media) => media.accept)
  .join(",");

function MediaPicker({
  value,
  context,
  onChange,
}: {
  value: MediaValue;
  context: InspectorContext;
  onChange: (next: MediaValue) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const type = value.mediaType ?? "image";
  const url = value.imageKey ? context.mediaUrl(value.imageKey) : undefined;
  const clear = () => onChange({ imageKey: undefined, mediaType: undefined, fileName: undefined });

  return (
    <div className="flex flex-col gap-2">
      {value.imageKey ? (
        <div className="relative">
          {url && (type === "image" || type === "sticker") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt=""
              className={cn(
                "h-32 w-full rounded-md border",
                type === "sticker" ? "object-contain" : "object-cover"
              )}
            />
          ) : url && type === "video" ? (
            <video src={url} controls className="h-40 w-full rounded-md border bg-black" />
          ) : (
            <div className="flex flex-col gap-2 rounded-md border p-2 pr-10">
              <div className="flex items-center gap-2 text-sm">
                <HugeiconsIcon
                  icon={type === "audio" ? MusicNote01Icon : File02Icon}
                  strokeWidth={2}
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{value.fileName || FLOW_MEDIA[type].label}</span>
              </div>
              {url && type === "audio" ? <audio src={url} controls className="h-8 w-full" /> : null}
            </div>
          )}
          <Button
            size="icon-sm"
            variant="secondary"
            aria-label="Remove attachment"
            className="absolute top-1.5 right-1.5"
            onClick={clear}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
          </Button>
        </div>
      ) : (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Spinner /> : <HugeiconsIcon icon={Attachment01Icon} strokeWidth={2} />} Add a
          picture, video, audio, document or sticker
        </Button>
      )}
      <input
        ref={input}
        type="file"
        accept={MEDIA_ACCEPT}
        className="hidden"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const mediaType = mediaTypeOf(file);
          const spec = FLOW_MEDIA[mediaType];
          if (file.size > spec.maxBytes) {
            toast.add({
              title: `WhatsApp takes ${spec.label.toLowerCase()}s up to ${spec.limit}.`,
              type: "error",
            });
            return;
          }
          setBusy(true);
          try {
            const imageKey = await context.upload(file);
            onChange({ imageKey, mediaType, fileName: file.name.slice(0, 240) });
          } catch {
            toast.add({ title: "The file could not be uploaded.", type: "error" });
          } finally {
            setBusy(false);
          }
        }}
      />
      {value.imageKey && (type === "audio" || type === "sticker") ? (
        <p className="text-[11px] text-muted-foreground">
          WhatsApp sends {type === "audio" ? "audio" : "stickers"} on its own, so the message goes
          as a separate bubble.
        </p>
      ) : null}
    </div>
  );
}

function OptionsEditor({
  node,
  patch,
}: {
  node: FlowNode;
  patch: (next: Partial<FlowNode>) => void;
}) {
  const options = node.options ?? [];
  const asList = options.length > FLOW_LIMITS.buttons;
  const set = (next: FlowNode["options"]) => patch({ options: next });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <Label className="text-xs font-medium">Buttons</Label>
        <span className="text-[11px] text-muted-foreground">
          {options.length === 0
            ? "None — the flow carries straight on"
            : asList
              ? "Sent as a list"
              : "Sent as reply buttons"}
        </span>
      </div>
      {options.map((option, index) => (
        <div key={option.id} className="flex flex-col gap-1.5 rounded-md border p-2">
          <div className="flex items-center gap-1">
            <Input
              value={option.title}
              maxLength={FLOW_LIMITS.title}
              placeholder={`Button ${index + 1}`}
              onChange={(event) =>
                set(options.map((item) => (item.id === option.id ? { ...item, title: event.target.value } : item)))
              }
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Move up"
              disabled={index === 0}
              onClick={() => {
                const next = [...options];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                set(next);
              }}
            >
              <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={2} />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Move down"
              disabled={index === options.length - 1}
              onClick={() => {
                const next = [...options];
                [next[index + 1], next[index]] = [next[index], next[index + 1]];
                set(next);
              }}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Remove button"
              onClick={() => set(options.filter((item) => item.id !== option.id))}
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            </Button>
          </div>
          {asList ? (
            <Input
              value={option.description ?? ""}
              maxLength={FLOW_LIMITS.description}
              placeholder="Description (optional)"
              onChange={(event) =>
                set(
                  options.map((item) =>
                    item.id === option.id ? { ...item, description: event.target.value } : item
                  )
                )
              }
            />
          ) : null}
        </div>
      ))}
      {options.length < FLOW_LIMITS.options ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => set([...options, { id: shortId(), title: "" }])}
        >
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> Add button
        </Button>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        Up to 3 show as buttons, up to 10 as a list. Drag from each button&apos;s dot on the canvas to
        where it leads.
      </p>
    </div>
  );
}

function ConditionEditor({
  condition,
  onChange,
}: {
  condition: FlowCondition;
  onChange: (next: FlowCondition) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Field label="Check">
        <SelectField
          aria-label="Condition"
          value={condition.kind}
          onValueChange={(kind) => onChange({ kind: kind as FlowCondition["kind"] })}
          options={[
            { value: "hours", label: "Business hours" },
            { value: "field", label: "A contact field or answer" },
            { value: "tag", label: "A contact tag" },
            { value: "channel", label: "The channel" },
          ]}
        />
      </Field>
      {condition.kind === "hours" ? (
        <>
          <Field label="Days">
            <div className="flex flex-wrap gap-1">
              {DAYS.map((day, index) => {
                const days = condition.days ?? [1, 2, 3, 4, 5, 6];
                const on = days.includes(index);
                return (
                  <Button
                    key={day}
                    size="sm"
                    variant={on ? "default" : "outline"}
                    onClick={() =>
                      onChange({
                        ...condition,
                        days: on ? days.filter((d) => d !== index) : [...days, index].sort(),
                      })
                    }
                  >
                    {day}
                  </Button>
                );
              })}
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="From">
              <Input
                type="time"
                value={condition.from ?? "09:00"}
                onChange={(event) => onChange({ ...condition, from: event.target.value })}
              />
            </Field>
            <Field label="To">
              <Input
                type="time"
                value={condition.to ?? "18:00"}
                onChange={(event) => onChange({ ...condition, to: event.target.value })}
              />
            </Field>
          </div>
          <p className="text-[11px] text-muted-foreground">In the workspace&apos;s time zone.</p>
        </>
      ) : null}
      {condition.kind === "field" ? (
        <>
          <Field label="Field" hint="A contact field, or a field an earlier question saved to.">
            <FieldPicker value={condition.field ?? ""} onChange={(field) => onChange({ ...condition, field })} />
          </Field>
          <Field label="Rule">
            <SelectField
              aria-label="Rule"
              value={condition.op ?? "is_set"}
              onValueChange={(op) => onChange({ ...condition, op: op as FlowCondition["op"] })}
              options={[
                { value: "is_set", label: "Is filled in" },
                { value: "not_set", label: "Is empty" },
                { value: "equals", label: "Is exactly" },
                { value: "contains", label: "Contains" },
              ]}
            />
          </Field>
          {condition.op === "equals" || condition.op === "contains" ? (
            <Field label="Value">
              <Input
                value={condition.value ?? ""}
                onChange={(event) => onChange({ ...condition, value: event.target.value })}
              />
            </Field>
          ) : null}
        </>
      ) : null}
      {condition.kind === "tag" ? (
        <Field label="Tag">
          <Input
            value={condition.value ?? ""}
            placeholder="vip"
            onChange={(event) => onChange({ ...condition, value: event.target.value })}
          />
        </Field>
      ) : null}
      {condition.kind === "channel" ? (
        <Field label="Channel">
          <SelectField
            aria-label="Channel"
            value={condition.value ?? ""}
            placeholder="Choose a channel"
            onValueChange={(value) => onChange({ ...condition, value })}
            options={CHANNELS}
          />
        </Field>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        Connect the Yes and No dots to where each case should go.
      </p>
    </div>
  );
}

const PLACEHOLDER_HINT = "Use {{name}}, {{email}} or any saved answer, like {{budget}}.";

export function NodeInspector({
  node,
  issues,
  context,
  readOnly,
  onChange,
  onDelete,
  onClose,
}: {
  node: FlowNode;
  issues: string[];
  context: InspectorContext;
  readOnly: boolean;
  onChange: (next: FlowNode) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const patch = (next: Partial<FlowNode>) => onChange({ ...node, ...next });
  const meta = NODE_META[node.type];
  const book = context.books.find((item) => item._id === node.bookId);

  return (
    <aside className="flex w-96 shrink-0 flex-col border-l bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <span className={cn("flex size-8 items-center justify-center rounded-lg", meta.tile)}>
          <HugeiconsIcon icon={meta.icon} strokeWidth={2} className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{NODE_LABEL[node.type]}</p>
          <p className="truncate text-xs text-muted-foreground">{meta.hint}</p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
        </Button>
      </div>

      <fieldset disabled={readOnly} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {issues.length > 0 ? (
          <div className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-xs text-destructive">
            {issues.map((issue) => (
              <p key={issue} className="flex gap-1.5">
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} className="mt-px size-3.5 shrink-0" />
                {issue}
              </p>
            ))}
          </div>
        ) : null}

        {node.type !== "start" ? (
          <Field label="Step name" hint="Only your team sees it, on the canvas and in the inbox.">
            <Input
              value={node.label ?? ""}
              maxLength={40}
              placeholder={NODE_LABEL[node.type]}
              onChange={(event) => patch({ label: event.target.value })}
            />
          </Field>
        ) : (
          <p className="text-sm text-muted-foreground">
            Every flow begins here. What starts it — keywords, greetings, ads, your AI agent —
            is set under <strong>Triggers</strong> at the top.
          </p>
        )}

        {node.type === "message" ? (
          <>
            <Field
              label="Message"
              hint={PLACEHOLDER_HINT}
              counter={`${(node.text ?? "").length}/${FLOW_LIMITS.body}`}
            >
              <Textarea
                rows={5}
                value={node.text ?? ""}
                maxLength={FLOW_LIMITS.body}
                onChange={(event) => patch({ text: event.target.value })}
              />
            </Field>
            <Field label="Attachment (optional)">
              <MediaPicker
                value={{ imageKey: node.imageKey, mediaType: node.mediaType, fileName: node.fileName }}
                context={context}
                onChange={patch}
              />
            </Field>
            {!node.imageKey || node.mediaType === "audio" || node.mediaType === "sticker" ? (
              <Field label="Header (optional)">
                <Input
                  value={node.header ?? ""}
                  maxLength={FLOW_LIMITS.header}
                  onChange={(event) => patch({ header: event.target.value })}
                />
              </Field>
            ) : null}
            <Field label="Footer (optional)">
              <Input
                value={node.footer ?? ""}
                maxLength={FLOW_LIMITS.footer}
                onChange={(event) => patch({ footer: event.target.value })}
              />
            </Field>
            <Separator />
            <OptionsEditor node={node} patch={patch} />
            {(node.options?.length ?? 0) > FLOW_LIMITS.buttons ? (
              <Field label="List button">
                <Input
                  value={node.listButton ?? ""}
                  maxLength={FLOW_LIMITS.listButton}
                  placeholder="See options"
                  onChange={(event) => patch({ listButton: event.target.value })}
                />
              </Field>
            ) : null}
            {(node.options?.length ?? 0) > 0 ? (
              <Field
                label="Save the choice to (optional)"
                hint="The button they tap is kept under this name, for later steps and the AI."
              >
                <Input
                  value={node.field ?? ""}
                  placeholder="interest"
                  onChange={(event) =>
                    patch({
                      field: event.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 40),
                    })
                  }
                />
              </Field>
            ) : (
              <>
                <Separator />
                <Field label="Link button (optional)" hint="Shown instead of buttons, opening a web page.">
                  <Input
                    value={node.linkUrl ?? ""}
                    placeholder="https://"
                    onChange={(event) => patch({ linkUrl: event.target.value })}
                  />
                </Field>
                {node.linkUrl ? (
                  <Field label="Link button text">
                    <Input
                      value={node.linkText ?? ""}
                      maxLength={FLOW_LIMITS.title}
                      placeholder="Open link"
                      onChange={(event) => patch({ linkText: event.target.value })}
                    />
                  </Field>
                ) : null}
              </>
            )}
          </>
        ) : null}

        {node.type === "ask" ? (
          <>
            <Field label="Question" hint={PLACEHOLDER_HINT}>
              <Textarea
                rows={3}
                value={node.text ?? ""}
                maxLength={FLOW_LIMITS.body}
                onChange={(event) => patch({ text: event.target.value })}
              />
            </Field>
            <Field label="Save the answer to" hint="Contact fields update the contact; others are kept with it.">
              <FieldPicker value={node.field ?? ""} onChange={(field) => patch({ field })} />
            </Field>
            <Field label="Expect">
              <SelectField
                aria-label="Expected answer"
                value={node.validate ?? "text"}
                onValueChange={(validate) => patch({ validate: validate as FlowNode["validate"] })}
                options={[
                  { value: "text", label: "Any text" },
                  { value: "number", label: "A number" },
                  { value: "email", label: "An email address" },
                  { value: "phone", label: "A phone number" },
                  { value: "date", label: "A date" },
                ]}
              />
            </Field>
            <p className="text-[11px] text-muted-foreground">
              If the reply is not an answer — a question, or something else — the AI answers it
              and offers to come back here. A badly formatted answer is asked for once more.
            </p>
          </>
        ) : null}

        {node.type === "condition" ? (
          <ConditionEditor
            condition={node.condition ?? { kind: "hours" }}
            onChange={(condition) => patch({ condition })}
          />
        ) : null}

        {node.type === "action" ? (
          <>
            <Field label="Action">
              <SelectField
                aria-label="Action"
                value={node.action ?? ""}
                placeholder="Choose an action"
                onValueChange={(action) => patch({ action: action as FlowNode["action"] })}
                options={[
                  { value: "tag", label: "Tag the contact" },
                  { value: "field", label: "Save a contact field" },
                  { value: "record", label: "File a record" },
                ]}
              />
            </Field>
            {node.action === "tag" ? (
              <Field label="Tag">
                <Input
                  value={node.tag ?? ""}
                  placeholder="home-loan"
                  onChange={(event) => patch({ tag: event.target.value })}
                />
              </Field>
            ) : null}
            {node.action === "field" ? (
              <>
                <Field label="Field">
                  <FieldPicker value={node.field ?? ""} onChange={(field) => patch({ field })} />
                </Field>
                <Field label="Value" hint={PLACEHOLDER_HINT}>
                  <Input value={node.value ?? ""} onChange={(event) => patch({ value: event.target.value })} />
                </Field>
              </>
            ) : null}
            {node.action === "record" ? (
              <>
                <Field label="Record book">
                  <SelectField
                    aria-label="Record book"
                    value={node.bookId ?? ""}
                    placeholder={context.books.length ? "Choose a book" : "No record books yet"}
                    onValueChange={(bookId) =>
                      patch({ bookId: bookId as Id<"recordBooks">, values: [] })
                    }
                    options={context.books.map((item) => ({ value: item._id, label: item.name }))}
                  />
                </Field>
                {book ? (
                  <div className="flex flex-col gap-2">
                    <Label className="text-xs font-medium">Fill in</Label>
                    {book.fields.map((field) => (
                      <div key={field.key} className="grid grid-cols-[7rem_1fr] items-center gap-2">
                        <span className="truncate text-xs text-muted-foreground">{field.label}</span>
                        <Input
                          value={node.values?.find((pair) => pair.key === field.key)?.value ?? ""}
                          placeholder={`{{${field.key}}}`}
                          onChange={(event) =>
                            patch({
                              values: [
                                ...(node.values ?? []).filter((pair) => pair.key !== field.key),
                                ...(event.target.value ? [{ key: field.key, value: event.target.value }] : []),
                              ],
                            })
                          }
                        />
                      </div>
                    ))}
                    <p className="text-[11px] text-muted-foreground">{PLACEHOLDER_HINT}</p>
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}

        {node.type === "ai" ? (
          <>
            <Field label="Agent">
              <SelectField
                aria-label="Agent"
                value={node.agentId ?? "__current"}
                onValueChange={(agentId) =>
                  patch({ agentId: agentId === "__current" ? undefined : (agentId as Id<"agents">) })
                }
                options={[
                  { value: "__current", label: "Whoever has the conversation" },
                  ...context.agents
                    .filter((agent) => agent.status === "active")
                    .map((agent) => ({ value: agent._id, label: agent.name })),
                ]}
              />
            </Field>
            <Field
              label="What should the AI do next?"
              hint="Passed to the agent with every choice and answer from the flow."
            >
              <Textarea
                rows={4}
                value={node.note ?? ""}
                placeholder="Recommend a plan that fits their budget and offer a site visit."
                onChange={(event) => patch({ note: event.target.value })}
              />
            </Field>
          </>
        ) : null}

        {node.type === "human" ? (
          <>
            <Field label="Message to the customer (optional)" hint={PLACEHOLDER_HINT}>
              <Textarea
                rows={3}
                value={node.text ?? ""}
                placeholder="Thanks! A colleague will reply here shortly."
                onChange={(event) => patch({ text: event.target.value })}
              />
            </Field>
            <Field label="Team">
              <SelectField
                aria-label="Team"
                value={node.department ?? "support"}
                onValueChange={(department) => patch({ department: department as FlowNode["department"] })}
                options={[
                  { value: "sales", label: "Sales" },
                  { value: "support", label: "Support" },
                  { value: "accounts", label: "Accounts" },
                  { value: "other", label: "Other" },
                ]}
              />
            </Field>
            <Field label="Reason for the team (optional)">
              <Input value={node.note ?? ""} onChange={(event) => patch({ note: event.target.value })} />
            </Field>
          </>
        ) : null}

        {node.type === "flow" ? (
          <Field label="Flow" hint="Saved answers carry over. The other flow must be on.">
            <SelectField
              aria-label="Flow"
              value={node.flowId ?? ""}
              placeholder={context.flows.length ? "Choose a flow" : "No other flows yet"}
              onValueChange={(flowId) => patch({ flowId: flowId as Id<"flows"> })}
              options={context.flows.map((flow) => ({
                value: flow._id,
                label: flow.status === "active" ? flow.name : `${flow.name} (off)`,
              }))}
            />
          </Field>
        ) : null}

        {node.type === "end" ? (
          <Field label="Goodbye message (optional)" hint={PLACEHOLDER_HINT}>
            <Textarea
              rows={3}
              value={node.text ?? ""}
              onChange={(event) => patch({ text: event.target.value })}
            />
          </Field>
        ) : null}
      </fieldset>

      {node.type !== "start" && !readOnly ? (
        <div className="border-t p-3">
          <Button variant="ghost" className="w-full text-destructive" onClick={onDelete}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} /> Delete step
          </Button>
        </div>
      ) : null}
    </aside>
  );
}
