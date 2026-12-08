"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useWorkspace } from "@/components/workspace-provider";
import { useAccess } from "@/components/use-access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { toast } from "@/components/ui/toast";
import { ListSkeleton } from "@/components/skeletons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Copy01Icon,
  Delete02Icon,
  PlusSignIcon,
  WorkflowSquare03Icon,
} from "@hugeicons/core-free-icons";
import { friendlyError } from "@/lib/errors";
import type { FlowTriggers } from "@/convex/lib/flows";

function triggerSummary(triggers: FlowTriggers): string {
  const parts: string[] = [];
  if (triggers.keywords.length) {
    parts.push(`Keywords: ${triggers.keywords.slice(0, 3).join(", ")}${triggers.keywords.length > 3 ? "…" : ""}`);
  }
  if (triggers.onGreeting) parts.push("Greetings");
  if (triggers.intent) parts.push("Matching requests");
  if (triggers.ads !== "none") parts.push(triggers.ads === "any" ? "Any ad" : "Chosen ads");
  if (triggers.aiCanStart) parts.push("AI can start it");
  return parts.length ? parts.join(" · ") : "No triggers yet";
}

function NewFlowDialog() {
  const workspace = useWorkspace();
  const router = useRouter();
  const create = useMutation(api.flows.create);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const flowId = await create({ workspaceId: workspace._id, name: name.trim() || "Untitled flow" });
      router.push(`/w/${workspace.slug}/flows/${flowId}`);
    } catch (error) {
      toast.add({ title: friendlyError(error), type: "error" });
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button>
            <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> New flow
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New flow</DialogTitle>
          <DialogDescription>
            Give it a name your team will recognise. You build the steps next.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-2">
            <Label htmlFor="flow-name">Name</Label>
            <Input
              id="flow-name"
              autoFocus
              value={name}
              maxLength={60}
              placeholder="Home loan enquiry"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void submit();
              }}
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => void submit()} disabled={busy}>
            Create and open
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function FlowsPage() {
  const workspace = useWorkspace();
  const router = useRouter();
  const access = useAccess();
  const canEdit = access.canEdit("build");
  const flows = useCachedQuery(api.flows.list, { workspaceId: workspace._id });
  const setStatus = useMutation(api.flows.setStatus);
  const duplicate = useMutation(api.flows.duplicate);
  const remove = useMutation(api.flows.remove);
  const [deleting, setDeleting] = useState<{ _id: Id<"flows">; name: string } | null>(null);
  const base = `/w/${workspace.slug}`;

  const toggle = async (flowId: Id<"flows">, on: boolean) => {
    try {
      await setStatus({ flowId, status: on ? "active" : "paused" });
    } catch (error) {
      toast.add({ title: friendlyError(error), type: "error" });
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Flows</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Guided button conversations you draw yourself. A flow answers while the
            customer taps through it, and hands them to your AI agents, with everything
            they chose, as soon as they ask something the flow does not cover.
          </p>
        </div>
        {canEdit ? <NewFlowDialog /> : null}
      </header>

      <Separator />

      {flows === undefined ? (
        <ListSkeleton rows={3} />
      ) : flows.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={WorkflowSquare03Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>No flows yet</EmptyTitle>
            <EmptyDescription>
              Draw a menu of buttons, questions and branches — for example a price list,
              a booking or a support triage — and choose what starts it: a keyword, a
              greeting, an ad, or your AI agent.
            </EmptyDescription>
          </EmptyHeader>
          {canEdit ? (
            <EmptyContent>
              <NewFlowDialog />
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {flows.map((flow) => (
            <Item key={flow._id} variant="outline" className="items-center">
              <ItemMedia variant="icon">
                <HugeiconsIcon icon={WorkflowSquare03Icon} strokeWidth={2} />
              </ItemMedia>
              <ItemContent>
                <ItemTitle className="flex flex-wrap items-center gap-2">
                  <Link href={`${base}/flows/${flow._id}`} className="hover:underline">
                    {flow.name}
                  </Link>
                  <Badge
                    variant={
                      flow.status === "active"
                        ? "default"
                        : flow.status === "draft"
                          ? "secondary"
                          : "ghost"
                    }
                  >
                    {flow.status === "active" ? "On" : flow.status === "draft" ? "Draft" : "Off"}
                  </Badge>
                </ItemTitle>
                <ItemDescription>
                  {flow.steps} {flow.steps === 1 ? "step" : "steps"} · {triggerSummary(flow.triggers)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  aria-label={flow.status === "active" ? "Turn off" : "Turn on"}
                  checked={flow.status === "active"}
                  disabled={!canEdit}
                  onCheckedChange={(on) => void toggle(flow._id, on)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push(`${base}/flows/${flow._id}`)}
                >
                  {canEdit ? "Edit" : "View"}
                </Button>
                {canEdit ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Duplicate"
                      onClick={async () => {
                        try {
                          const copy = await duplicate({ flowId: flow._id });
                          router.push(`${base}/flows/${copy}`);
                        } catch (error) {
                          toast.add({ title: friendlyError(error), type: "error" });
                        }
                      }}
                    >
                      <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete"
                      onClick={() => setDeleting({ _id: flow._id, name: flow.name })}
                    >
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
                    </Button>
                  </>
                ) : null}
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleting?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Customers part-way through it are handed to your AI agents. Buttons they
              already have stop doing anything special.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                if (!deleting) return;
                try {
                  await remove({ flowId: deleting._id });
                } catch (error) {
                  toast.add({ title: friendlyError(error), type: "error" });
                }
                setDeleting(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
