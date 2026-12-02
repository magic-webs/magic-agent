"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  DEFAULT_MESSAGES_PER_SESSION,
  ESCALATION_HOLD_MINUTES,
  MESSAGE_LIMIT_SESSION_HOURS,
  PAUSE_CHOICES_MINUTES,
  pauseLabel,
} from "@/convex/lib/shared";
import { SelectField } from "@/components/select-field";
import { useWorkspace } from "@/components/workspace-provider";
import { useAccess } from "@/components/use-access";
import { TwoFactorCard } from "@/components/two-factor-card";
import { PasskeysCard } from "@/components/passkeys-card";
import { McpConnectorCard } from "@/components/mcp-connector-card";
import { StorageCard } from "@/components/storage-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/toast";
import { THEMES } from "@/components/workspace-theme";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ComputerIcon,
  Delete02Icon,
  FloppyDiskIcon,
  Moon02Icon,
  Sun03Icon,
} from "@hugeicons/core-free-icons";

import { setAppearance, useAppearance } from "@/components/appearance";
import { APPEARANCES } from "@/lib/appearance";
import { friendlyError } from "@/lib/errors";

const APPEARANCE_ICONS = { light: Sun03Icon, dark: Moon02Icon, system: ComputerIcon };

const TABS = ["access", "conversations", "assistant", "theme", "storage", "danger"] as const;
const OWNER_TABS: readonly string[] = ["conversations", "assistant", "danger"];

/**
 * Light, dark or the device's setting. Unlike everything else on this page it
 * is not the workspace's: it is kept in this browser, applies the moment it is
 * picked, and needs no Save.
 */
function AppearanceCard() {
  const appearance = useAppearance();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>
          Just for you, on this browser. It applies straight away — also under
          your name at the bottom of the sidebar.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-3 sm:max-w-md" role="radiogroup" aria-label="Appearance">
          {APPEARANCES.map((option) => {
            const Icon = APPEARANCE_ICONS[option.value];
            const selected = appearance === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setAppearance(option.value)}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-xl border p-3 text-sm font-medium transition-colors",
                  selected
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-border hover:border-foreground/20"
                )}
              >
                <HugeiconsIcon icon={Icon} strokeWidth={selected ? 2.5 : 2} className="size-5" />
                {option.label}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export default function WorkspaceSettingsPage() {
  const workspace = useWorkspace();
  const updateWorkspace = useMutation(api.workspaces.update);
  const { isOwner } = useAccess();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get("tab");
  const tab =
    TABS.find((name) => name === requested && (isOwner || !OWNER_TABS.includes(name))) ?? "access";

  const openTab = (next: string) => {
    const query = new URLSearchParams(params.toString());
    if (next === "access") query.delete("tab");
    else query.set("tab", next);
    const search = query.toString();
    router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
  };

  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    theme: workspace.theme ?? "",
    maxMessages: (
      workspace.maxMessagesPerConversation ?? DEFAULT_MESSAGES_PER_SESSION
    ).toString(),
    quietOnClosing: workspace.quietOnClosing ?? false,
    holdEscalated: workspace.holdEscalated ?? false,
    holdEscalatedMinutes: workspace.holdEscalatedMinutes ?? ESCALATION_HOLD_MINUTES,
  });

  // Re-seed the form if a different workspace is opened. Adjusting state during
  // render is the supported pattern; React re-runs this pass immediately.
  const [formFor, setFormFor] = useState<string>(workspace._id);
  if (formFor !== workspace._id) {
    setFormFor(workspace._id);
    setForm({
      theme: workspace.theme ?? "",
      maxMessages: (
      workspace.maxMessagesPerConversation ?? DEFAULT_MESSAGES_PER_SESSION
    ).toString(),
      quietOnClosing: workspace.quietOnClosing ?? false,
      holdEscalated: workspace.holdEscalated ?? false,
      holdEscalatedMinutes: workspace.holdEscalatedMinutes ?? ESCALATION_HOLD_MINUTES,
    });
  }

  const set = <K extends keyof typeof form>(
    key: K,
    value: (typeof form)[K]
  ) => setForm((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      await updateWorkspace({
        workspaceId: workspace._id,
        // Sent as "" rather than undefined when the default is chosen: an
        // undefined arg is dropped before it reaches the mutation, so the
        // stored theme would never clear.
        theme: form.theme,
        maxMessagesPerConversation: Number(
          form.maxMessages.trim() || DEFAULT_MESSAGES_PER_SESSION
        ),
        quietOnClosing: form.quietOnClosing,
        holdEscalated: form.holdEscalated,
        holdEscalatedMinutes: form.holdEscalatedMinutes,
      });
      toast.add({ title: "Workspace saved", type: "success" });
    } catch (error) {
      toast.add({
        title: "Save failed",
        description: friendlyError(error),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      {/* Sticky so Save stays reachable however far down the form you are. */}
      <header className="sticky top-0 z-20 flex flex-wrap items-end justify-between gap-3 border-b bg-background/95 px-4 py-4 backdrop-blur sm:px-6">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            Workspace settings
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Access, delivery and appearance. The company profile agents answer
            from lives under Build.
          </p>
        </div>
        <Button onClick={save} disabled={saving}>
          {saving ? <Spinner /> : <HugeiconsIcon icon={FloppyDiskIcon} strokeWidth={2} />} Save
        </Button>
      </header>

      <div className="flex min-w-0 flex-col gap-5 p-4 sm:p-6">
        <Tabs value={tab} onValueChange={(next) => openTab(String(next))} className="gap-4">
          <TabsList>
            <TabsTrigger value="access">Access</TabsTrigger>
            {isOwner ? (
              <>
                <TabsTrigger value="conversations">Conversations</TabsTrigger>
                <TabsTrigger value="assistant">Assistant</TabsTrigger>
              </>
            ) : null}
            <TabsTrigger value="theme">Theme</TabsTrigger>
            <TabsTrigger value="storage">Storage</TabsTrigger>
            {isOwner ? <TabsTrigger value="danger">Danger zone</TabsTrigger> : null}
          </TabsList>

          <TabsContent value="access" className="flex flex-col gap-4">
            {/* The signed-in login's own: the company's, or a human agent's. */}
            <TwoFactorCard />
            <PasskeysCard />
          </TabsContent>

          <TabsContent value="conversations" className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Message limit</CardTitle>
                <CardDescription>
                  Once a conversation holds this many messages within a{" "}
                  {MESSAGE_LIMIT_SESSION_HOURS}-hour session, the agents stop
                  replying until the session runs out. Customer messages are
                  still recorded, and your team can keep answering by hand. Set
                  0 for no limit.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col gap-1.5 sm:max-w-xs">
                  <Label htmlFor="s-max-messages">
                    Messages per {MESSAGE_LIMIT_SESSION_HOURS} hours
                  </Label>
                  <Input
                    id="s-max-messages"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    value={form.maxMessages}
                    placeholder={String(DEFAULT_MESSAGES_PER_SESSION)}
                    onChange={(event) => set("maxMessages", event.target.value)}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Exit chat</CardTitle>
                <CardDescription>
                  When a customer only closes the chat — &ldquo;ok thank
                  you&rdquo;, &ldquo;thanks&rdquo;, &ldquo;bye&rdquo;,
                  &ldquo;dhanyavad&rdquo;, a 👍 or 🙏 — the agents don&apos;t
                  reply. A plain &ldquo;ok&rdquo; after the agent asked a
                  question still gets an answer, since it may mean yes. The
                  message is still recorded in the inbox.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between gap-4 sm:max-w-md">
                  <Label htmlFor="s-quiet-on-closing">
                    Don&apos;t reply to thank-you and goodbye messages
                  </Label>
                  <Switch
                    id="s-quiet-on-closing"
                    checked={form.quietOnClosing}
                    onCheckedChange={(checked) => set("quietOnClosing", checked)}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Escalated chats</CardTitle>
                <CardDescription>
                  When an agent escalates a chat to your team, it sends its
                  last message — that a colleague will be in touch — and then
                  stays quiet until someone from the team replies. If nobody
                  replies in time, the agent answers again so the customer is
                  not left waiting. A handover rule that pauses the agent uses
                  its own time instead.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4 sm:max-w-md">
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor="s-hold-escalated">
                    Hold escalated chats for the team
                  </Label>
                  <Switch
                    id="s-hold-escalated"
                    checked={form.holdEscalated}
                    onCheckedChange={(checked) => set("holdEscalated", checked)}
                  />
                </div>
                {form.holdEscalated ? (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="s-hold-escalated-for">
                      Agent answers again if nobody replies within
                    </Label>
                    <SelectField
                      id="s-hold-escalated-for"
                      value={String(form.holdEscalatedMinutes)}
                      onValueChange={(value) =>
                        set("holdEscalatedMinutes", Number(value))
                      }
                      options={PAUSE_CHOICES_MINUTES.map((minutes) => ({
                        value: String(minutes),
                        label: pauseLabel(minutes),
                      }))}
                    />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="assistant">
            <McpConnectorCard
              workspaceId={workspace._id}
              workspaceName={workspace.name}
            />
          </TabsContent>
          <TabsContent value="theme" className="flex flex-col gap-4">
            <AppearanceCard />
            <Card>
              <CardHeader>
                <CardTitle>Palette</CardTitle>
                <CardDescription>
                  The colours this workspace&apos;s console renders in, for
                  everyone. Light and dark are each person&apos;s own, above.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-3 sm:grid-cols-2">
                  {THEMES.map((option) => {
                    const value = option.id ?? "";
                    const selected = form.theme === value;
                    return (
                      <button
                        key={option.name}
                        type="button"
                        onClick={() => set("theme", value)}
                        aria-pressed={selected}
                        className={cn(
                          "flex flex-col gap-3 rounded-xl border p-4 text-left transition-colors",
                          selected
                            ? "border-primary ring-2 ring-primary/30"
                            : "border-border hover:border-foreground/20"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{option.name}</span>
                          {selected ? (
                            <Badge>selected</Badge>
                          ) : null}
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {option.description}
                        </p>
                        {/* Scoping the swatch row to the theme lets each one
                            preview its own tokens rather than the active ones. */}
                        <div
                          data-theme={option.id ?? "default"}
                          className="flex gap-1.5"
                        >
                          {option.swatches.map((colour) => (
                            <span
                              key={colour}
                              className="size-7 flex-1 rounded-md"
                              style={{ background: colour }}
                            />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  Save to apply. The change takes effect immediately for
                  everyone who opens this workspace.
                </p>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="storage" className="flex flex-col gap-4">
            <StorageCard workspaceId={workspace._id} />
          </TabsContent>
          <TabsContent value="danger">
            <Card>
              <CardHeader>
                <CardTitle>Danger zone</CardTitle>
                <CardDescription>
                  Deleting a workspace removes its agents, knowledge, catalogue,
                  orders, conversations, tools and channels.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DeleteWorkspace />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

/**
 * Deleting a workspace, behind the workspace's own name.
 *
 * Everything else on this page is reversible; this is the one control that
 * takes a company's agents, catalogue, orders and transcripts with it. A
 * confirmation you clear by clicking "yes" is the same single gesture as the
 * button that opened it, so the name has to be typed out — which is also what
 * stops the wrong workspace being deleted by somebody who had two tabs open.
 */
function DeleteWorkspace() {
  const workspace = useWorkspace();
  const router = useRouter();
  const removeWorkspace = useMutation(api.workspaces.remove);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Case and surrounding space are forgiven. The point is a deliberate act,
  // not a spelling test — and a workspace called "ZeroStyle" should not need
  // the capital S remembered.
  const matches =
    typed.trim().toLowerCase() === workspace.name.trim().toLowerCase();

  const submit = async () => {
    if (!matches || deleting) return;
    setDeleting(true);
    try {
      await removeWorkspace({ workspaceId: workspace._id });
      toast.add({ title: "Workspace deleted", type: "success" });
      router.push("/");
    } catch (caught) {
      toast.add({
        title: "Could not delete the workspace",
        description: friendlyError(caught),
        type: "error",
      });
      setDeleting(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Cleared on the way out, so reopening never finds the box already
        // filled in from the last time somebody thought about it.
        if (!next) setTyped("");
      }}
    >
      <AlertDialogTrigger
        render={
          <Button variant="destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} /> Delete this workspace
          </Button>
        }
      />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {workspace.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Everything in this workspace is permanently removed. This cannot be
            undone.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="delete-confirm" className="text-sm font-normal">
            Type{" "}
            <span className="font-medium text-foreground">
              {workspace.name}
            </span>{" "}
            to confirm
          </Label>
          <Input
            id="delete-confirm"
            value={typed}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Workspace name"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              // Enter only once the name is right, which is the same bar the
              // button answers to.
              if (event.key === "Enter") {
                event.preventDefault();
                void submit();
              }
            }}
          />
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel render={<Button variant="ghost">Cancel</Button>} />
          <AlertDialogAction
            render={
              <Button
                variant="destructive"
                disabled={!matches || deleting}
                onClick={() => void submit()}
              >
                {deleting ? <Spinner /> : null} Delete permanently
              </Button>
            }
          />
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
