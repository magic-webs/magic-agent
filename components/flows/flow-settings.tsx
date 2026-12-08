"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { SelectField } from "@/components/select-field";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DEFAULT_RESUME,
  FLOW_LIMITS,
  type FlowResume,
  type FlowTriggers,
} from "@/convex/lib/flows";

export type FlowSettings = {
  description: string;
  triggers: FlowTriggers;
  resume: FlowResume;
};

function Row({
  title,
  hint,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start justify-between gap-4">
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </label>
  );
}

export function FlowSettingsDialog({
  open,
  onOpenChange,
  value,
  readOnly,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: FlowSettings;
  readOnly: boolean;
  onApply: (next: FlowSettings) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [keywords, setKeywords] = useState(value.triggers.keywords.join(", "));
  const [adIds, setAdIds] = useState((value.triggers.adIds ?? []).join("\n"));
  const triggers = draft.triggers;
  const setTriggers = (next: Partial<FlowTriggers>) =>
    setDraft((prev) => ({ ...prev, triggers: { ...prev.triggers, ...next } }));
  const setResume = (next: Partial<FlowResume>) =>
    setDraft((prev) => ({ ...prev, resume: { ...prev.resume, ...next } }));

  const apply = () => {
    onApply({
      ...draft,
      triggers: {
        ...triggers,
        keywords: keywords
          .split(/[,\n]/)
          .map((word) => word.trim())
          .filter(Boolean)
          .slice(0, FLOW_LIMITS.keywords),
        adIds: adIds
          .split(/[,\s]+/)
          .map((id) => id.trim())
          .filter(Boolean),
      },
    });
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDraft(value);
          setKeywords(value.triggers.keywords.join(", "));
          setAdIds((value.triggers.adIds ?? []).join("\n"));
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Triggers and settings</DialogTitle>
          <DialogDescription>
            What starts this flow, and what happens when a customer steps out of it.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset disabled={readOnly} className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <Label>Keywords</Label>
              <Input
                value={keywords}
                placeholder="price, menu, home loan"
                onChange={(event) => setKeywords(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Separated by commas. A message containing one of them starts the flow at any
                time, without the AI.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>Start when the customer asks for…</Label>
              <Textarea
                rows={2}
                maxLength={FLOW_LIMITS.intent}
                value={triggers.intent ?? ""}
                placeholder="A home loan, its interest rate or eligibility"
                onChange={(event) => setTriggers({ intent: event.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Checked on the first message of a conversation. The same line tells your AI
                agent when to open this flow later on.
              </p>
            </div>

            <Row
              title="Start on a greeting"
              hint="A “hi” or a message with no clear request opens this flow in place of the welcome menu."
              checked={triggers.onGreeting}
              onChange={(onGreeting) => setTriggers({ onGreeting })}
            />

            <Row
              title="The AI agent can start it"
              hint="Your agents get a tool to open this flow when a customer needs it mid-conversation."
              checked={triggers.aiCanStart}
              onChange={(aiCanStart) => setTriggers({ aiCanStart })}
            />

            <div className="flex flex-col gap-1.5">
              <Label>Click-to-WhatsApp ads</Label>
              <SelectField
                aria-label="Ads"
                value={triggers.ads}
                onValueChange={(ads) => setTriggers({ ads: ads as FlowTriggers["ads"] })}
                options={[
                  { value: "none", label: "Do not start from ads" },
                  { value: "any", label: "Start for anyone who comes from an ad" },
                  { value: "listed", label: "Start only for these ads" },
                ]}
              />
              {triggers.ads === "listed" ? (
                <Textarea
                  rows={2}
                  value={adIds}
                  placeholder="Ad IDs, one per line"
                  onChange={(event) => setAdIds(event.target.value)}
                />
              ) : null}
            </div>

            <Separator />

            <Row
              title="Offer to continue"
              hint="After the AI answers something off the flow, send a button to pick up where the customer left off."
              checked={draft.resume.enabled}
              onChange={(enabled) => setResume({ enabled })}
            />
            {draft.resume.enabled ? (
              <div className="grid gap-3 sm:grid-cols-[1fr_9rem_9rem]">
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs">Message</Label>
                  <Input
                    value={draft.resume.text ?? ""}
                    placeholder={DEFAULT_RESUME.text}
                    onChange={(event) => setResume({ text: event.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs">Yes button</Label>
                  <Input
                    value={draft.resume.yes ?? ""}
                    maxLength={FLOW_LIMITS.title}
                    placeholder={DEFAULT_RESUME.yes}
                    onChange={(event) => setResume({ yes: event.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs">No button</Label>
                  <Input
                    value={draft.resume.no ?? ""}
                    maxLength={FLOW_LIMITS.title}
                    placeholder={DEFAULT_RESUME.no}
                    onChange={(event) => setResume({ no: event.target.value })}
                  />
                </div>
              </div>
            ) : null}

            <Separator />

            <div className="flex flex-col gap-1.5">
              <Label>Notes for your team (optional)</Label>
              <Textarea
                rows={2}
                maxLength={300}
                value={draft.description}
                onChange={(event) => setDraft((prev) => ({ ...prev, description: event.target.value }))}
              />
            </div>
          </fieldset>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {readOnly ? "Close" : "Cancel"}
          </Button>
          {readOnly ? null : <Button onClick={apply}>Apply</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
