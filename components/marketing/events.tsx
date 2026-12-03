"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import {
  DEFAULT_EVENT_TOUCHES,
  EVENT_TOUCHES,
  GUEST_SEGMENTS,
  addDays,
  defaultSegment,
  type GuestSegment,
  eventDateLabel,
  templateBlocker,
  touchLabel,
  zonedToInstant,
} from "@/convex/lib/marketing";
import { useWorkspace } from "@/components/workspace-provider";
import { useHourBucket } from "@/components/use-now";
import { SelectField } from "@/components/select-field";
import { TestSendButton } from "@/components/marketing/test-send";
import {
  AudiencePicker,
  EVERYONE,
  isEveryone,
  type AudienceChoice,
} from "@/components/marketing/audience/audience-picker";
import type { Category } from "@/components/marketing/audience/shared";
import {
  HOURS,
  STATUS_VARIANT,
  dayLabel,
  fail,
  formatDate,
  hourLabel,
  previewTemplate,
  rate,
  shortDayLabel,
  statusLabel,
  templateOptionLabel,
  templateReady,
} from "@/components/marketing/format";
import { ConfirmButton } from "@/components/marketing/calendar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  AlertCircleIcon,
  CalendarCheckIn01Icon,
  Delete02Icon,
  Megaphone01Icon,
  PencilEdit02Icon,
  PlusSignIcon,
  SentIcon,
  SparklesIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { useMarketingAction, useMarketingMutation, useMarketingQuery } from "@/lib/marketing-backend";

/**
 * The Events tab: the business's own events, each with the reminders the
 * marketing desk writes and sends for it — before, on the day and after.
 *
 * A reminder is an ordinary calendar entry, so it also shows on the Calendar
 * tab; opening it from either place lands on the same dialog.
 */

export type Campaign = FunctionReturnType<typeof api.marketingCampaigns.list>[number];
type Touch = Campaign["touches"][number];
type Template = Doc<"marketingTemplates"> & { metaBody: string };

const MESSAGE_VARIABLE = /\{\{\s*message\s*\}\}/;
const VENUE_VARIABLE = /\{\{\s*venue\s*\}\}/;

const isPending = (touch: Touch) =>
  touch.status === "draft" || touch.status === "scheduled";

const GONE_LABEL: Record<Touch["status"], string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending now",
  sent: "Already sent",
  failed: "Failed to send",
  paused: "Paused",
  cancelled: "Cancelled",
};

/** Templates for events first, then the rest, so the right one is on top. */
function templateOptions(templates: Template[]) {
  return [...templates]
    .sort((a, b) => Number(b.occasion === "event") - Number(a.occasion === "event"))
    .map((template) => ({
      value: template._id as string,
      label: templateOptionLabel(template),
    }));
}

// ------------------------------------------------------------------ the tab

export function draftForCampaign(campaign: Campaign): CampaignDraft {
  return {
      campaignId: campaign._id,
      title: campaign.title,
      date: campaign.date,
      startTime: campaign.startTime ?? "",
      venue: campaign.venue ?? "",
      details: campaign.details,
      offer: campaign.offer ?? "",
      link: campaign.link ?? "",
      templateId: campaign.templateId,
      sendHour: campaign.sendHour,
      touches: campaign.touches
        .filter(isPending)
        .map((touch) => touch.offsetDays ?? 0),
      sent: campaign.touches.filter((touch) => !isPending(touch)),
      audience: campaign.audience ?? EVERYONE,
      segments: Object.fromEntries(
        campaign.touches
          .filter((touch) => touch.guestSegment)
          .map((touch) => [touch.offsetDays ?? 0, touch.guestSegment!])
      ),
    };
}

export function EventsTab({
  campaigns,
  templates,
  categories,
  today,
  startNew = false,
  onOpenTouch,
  onCreateTemplate,
}: {
  campaigns: Campaign[] | undefined;
  templates: Template[];
  categories: Category[];
  today: string;
  startNew?: boolean;
  onOpenTouch: (touch: Touch) => void;
  onCreateTemplate: () => void;
}) {
  const workspace = useWorkspace();
  const router = useRouter();

  const eventTemplate =
    templates.find((t) => t.occasion === "event" && templateReady(t)) ??
    templates.find((t) => t.occasion === "event");

  const blankDraft = (): CampaignDraft => ({
      title: "",
      date: addDays(today, 7),
      startTime: "",
      venue: "",
      details: "",
      offer: "",
      link: "",
      templateId: eventTemplate?._id,
      sendHour: 10,
      touches: [...DEFAULT_EVENT_TOUCHES],
      audience: EVERYONE,
      segments: {},
    });
  const [draft, setDraft] = useState<CampaignDraft | null>(() => (startNew ? blankDraft() : null));
  const newCampaign = () => setDraft(blankDraft());

  const openCampaign = (campaign: Campaign) => setDraft(draftForCampaign(campaign));

  // Upcoming until its last reminder has gone: an event yesterday still has
  // its thank-you to send today.
  const upcoming = (campaigns ?? [])
    .filter((c) => c.date >= today || c.touches.some(isPending))
    .sort((a, b) => a.date.localeCompare(b.date));
  const past = (campaigns ?? []).filter((c) => !upcoming.includes(c));

  return (
    <div className="flex flex-col gap-4">
      <EventsHeader onNew={newCampaign} />

      {!eventTemplate ? (
        <Alert>
          <HugeiconsIcon icon={Megaphone01Icon} strokeWidth={2} />
          <AlertTitle>Reminders need an event template</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            <p>
              One approved WhatsApp template carries every reminder, with the desk&apos;s
              line for each in <code>{"{{message}}"}</code>.
            </p>
            <Button size="sm" variant="outline" onClick={onCreateTemplate}>
              <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> Create the reminder template
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {campaigns === undefined ? (
        <EventCardsSkeleton />
      ) : campaigns.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={CalendarCheckIn01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>No events yet</EmptyTitle>
            <EmptyDescription>
              A launch, a workshop, a sale weekend — add it with its details and the
              desk sends the reminders on its own.
            </EmptyDescription>
          </EmptyHeader>
          <Button onClick={newCampaign}>
            <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> New event
          </Button>
        </Empty>
      ) : (
        <>
          {upcoming.map((campaign) => (
            <EventCard
              key={campaign._id}
              campaign={campaign}
              templates={templates}
              locale={workspace.locale}
              onEdit={() => openCampaign(campaign)}
              onGuests={() => router.push(`/w/${workspace.slug}/marketing/events/${campaign._id}`)}
              onOpenTouch={onOpenTouch}
            />
          ))}
          {past.length > 0 ? (
            <>
              <h3 className="mt-2 text-sm font-medium text-muted-foreground">Past</h3>
              {past.map((campaign) => (
                <EventCard
                  key={campaign._id}
                  campaign={campaign}
                  templates={templates}
                  locale={workspace.locale}
                  onEdit={() => openCampaign(campaign)}
                  onGuests={() => router.push(`/w/${workspace.slug}/marketing/events/${campaign._id}`)}
                  onOpenTouch={onOpenTouch}
                />
              ))}
            </>
          ) : null}
        </>
      )}

      <CampaignDialog draft={draft} setDraft={setDraft} templates={templates} categories={categories} />
    </div>
  );
}

function EventsHeader({ onNew }: { onNew?: () => void }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Events</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          An announcement, reminders, the day itself and the follow-up after — each written by
          the marketing desk, sent to the right guests, with replies read as RSVPs.
        </p>
      </div>
      <Button disabled={!onNew} onClick={onNew}>
        <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> New event
      </Button>
    </div>
  );
}

export function EventsTabSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <EventsHeader />
      <EventCardsSkeleton />
    </div>
  );
}

function EventCardsSkeleton() {
  return (
    <>
      <EventCardSkeleton index={0} />
      <EventCardSkeleton index={1} />
    </>
  );
}

const TITLE_WIDTHS = ["w-40", "w-52", "w-32"];
const MESSAGE_WIDTHS = ["w-2/3", "w-1/2", "w-5/6", "w-3/4"];

export function EventCardSkeleton({ index = 0 }: { index?: number }) {
  return (
    <Card size="sm" aria-hidden>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex w-12 shrink-0 flex-col items-center gap-1.5 rounded-md border border-border py-1">
            <Skeleton className="h-2.5 w-6" />
            <Skeleton className="h-4 w-5" />
          </div>
          <div className="flex min-w-0 flex-col">
            <div className="flex h-5 items-center">
              <Skeleton className={cn("h-3.5 max-w-full", TITLE_WIDTHS[index % TITLE_WIDTHS.length])} />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-56 max-w-full" />
            </div>
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <Skeleton className="h-7 w-7 rounded-lg sm:w-20" />
          <Skeleton className="h-7 w-7 rounded-lg sm:w-16" />
        </div>
      </CardHeader>
      <CardContent>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {DEFAULT_EVENT_TOUCHES.map((offset, row) => (
            <div key={offset} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-start sm:gap-3">
              <div className="flex shrink-0 items-center justify-between gap-2 sm:w-36 sm:flex-col sm:items-start sm:gap-0">
                <div className="flex h-5 items-center">
                  <Skeleton className="h-3.5 w-24" />
                </div>
                <div className="flex h-4 items-center">
                  <Skeleton className="h-3 w-28" />
                </div>
                <div className="flex h-4 items-center">
                  <Skeleton className="h-3 w-20" />
                </div>
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex h-5 items-center">
                  <Skeleton className="h-3.5 w-full" />
                </div>
                <div className="flex h-5 items-center">
                  <Skeleton className={cn("h-3.5", MESSAGE_WIDTHS[(row + index) % MESSAGE_WIDTHS.length])} />
                </div>
              </div>
              <Skeleton className="h-5 w-16 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function EventCard({
  campaign,
  templates,
  locale,
  onEdit,
  onGuests,
  onOpenTouch,
}: {
  campaign: Campaign;
  templates: Template[];
  locale: string;
  onEdit: () => void;
  onGuests: () => void;
  onOpenTouch: (touch: Touch) => void;
}) {
  const workspace = useWorkspace();
  const template = templates.find((t) => t._id === campaign.templateId);
  const waiting = campaign.touches.some(isPending);
  const sentKeys = campaign.touches.filter((t) => t.startedAt).map((t) => `event:${t._id}`);
  const stats = useMarketingQuery(
    api.marketing.stats,
    sentKeys.length ? { workspaceId: workspace._id, keys: sentKeys } : "skip"
  );
  const guests = useMarketingQuery(api.eventGuests.summary, { campaignId: campaign._id });

  return (
    <Card size="sm">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex w-12 shrink-0 flex-col items-center rounded-md border border-border py-1">
            <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
              {formatDate(campaign.date, { month: "short" })}
            </span>
            <span className="text-lg leading-none font-semibold tabular-nums">
              {formatDate(campaign.date, { day: "numeric" })}
            </span>
          </div>
          <div className="min-w-0">
            <CardTitle className="truncate">{campaign.title}</CardTitle>
            <CardDescription className="truncate">
              {eventDateLabel(campaign.date, campaign.startTime, locale)}
              {campaign.venue ? ` · ${campaign.venue}` : ""}
            </CardDescription>
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <Button size="sm" variant="ghost" aria-label="Guests" className="max-sm:px-1.5" onClick={onGuests}>
            <HugeiconsIcon icon={UserGroupIcon} strokeWidth={2} /> <span className="hidden sm:inline">Guests</span>
          </Button>
          <Button size="sm" variant="outline" aria-label="Edit" className="max-sm:px-1.5" onClick={onEdit}>
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={2} /> <span className="hidden sm:inline">Edit</span>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {guests && (guests.going || guests.maybe || guests.declined || guests.attended) ? (
          <div className="flex flex-wrap gap-1.5 text-xs">
            <Badge variant="secondary">{guests.going} going</Badge>
            <Badge variant="outline">{guests.maybe} maybe</Badge>
            <Badge variant="outline">{guests.declined} can&apos;t come</Badge>
            {guests.attended ? <Badge>{guests.attended} came</Badge> : null}
          </div>
        ) : null}
        {waiting && !campaign.templateId ? (
          <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} className="size-3.5 shrink-0" />
            No template picked, so the reminders are drafts and will not send.
          </p>
        ) : waiting && template && !templateReady(template) ? (
          <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} className="size-3.5 shrink-0" />
            {templateBlocker(template)}
          </p>
        ) : null}

        {campaign.touches.length === 0 ? (
          <p className="text-sm text-muted-foreground">No reminders.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {campaign.touches.map((touch) => (
              <li key={touch._id}>
                <button
                  type="button"
                  onClick={() => onOpenTouch(touch)}
                  className="flex w-full flex-col gap-1 p-3 text-left transition-colors hover:bg-muted/40 sm:flex-row sm:items-start sm:gap-3"
                >
                  <span className="flex shrink-0 items-center justify-between gap-2 sm:w-36 sm:flex-col sm:items-start sm:gap-0">
                    <span className="text-sm font-medium">
                      {touchLabel(touch.offsetDays ?? 0)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {shortDayLabel(touch.date)} · {hourLabel(touch.sendHour)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      To {segmentLabel(touch.guestSegment ?? defaultSegment(touch.offsetDays ?? 0)).toLowerCase()}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 text-sm",
                      touch.message ? "line-clamp-2 text-muted-foreground" : "text-muted-foreground italic"
                    )}
                  >
                    {touch.message ??
                      (isPending(touch) ? "The desk is writing this one…" : "—")}
                  </span>
                  <span className="flex flex-col items-start gap-1 sm:items-end">
                    <Badge variant={STATUS_VARIANT[touch.status]}>
                      {statusLabel(touch.status, touch.sentCount)}
                    </Badge>
                    {stats?.[`event:${touch._id}`]?.sent ? (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {rate(stats[`event:${touch._id}`].read, stats[`event:${touch._id}`].sent)} read ·{" "}
                        {stats[`event:${touch._id}`].replied} replied
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// -------------------------------------------------------------- the editor

export type CampaignDraft = {
  campaignId?: Id<"marketingCampaigns">;
  title: string;
  date: string;
  startTime: string;
  venue: string;
  details: string;
  offer: string;
  link: string;
  templateId?: Id<"marketingTemplates">;
  sendHour: number;
  touches: number[];
  /** Reminders already gone out, which a save leaves alone. */
  sent?: Touch[];
  audience: AudienceChoice;
  segments: Partial<Record<number, GuestSegment>>;
};

const segmentLabel = (segment: GuestSegment) =>
  GUEST_SEGMENTS.find((row) => row.value === segment)?.label ?? segment;

export function CampaignDialog({
  draft,
  setDraft,
  templates,
  categories,
  onDeleted,
}: {
  draft: CampaignDraft | null;
  setDraft: (next: CampaignDraft | null) => void;
  templates: Template[];
  categories: Category[];
  onDeleted?: () => void;
}) {
  const workspace = useWorkspace();
  const now = useHourBucket();
  const save = useMarketingMutation(api.marketingCampaigns.save);
  const remove = useMarketingMutation(api.marketingCampaigns.remove);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [audienceValid, setAudienceValid] = useState(true);

  if (!draft) {
    if (!audienceValid) setAudienceValid(true);
    return <Dialog open={false} />;
  }

  const set = <K extends keyof CampaignDraft>(key: K, value: CampaignDraft[K]) =>
    setDraft({ ...draft, [key]: value });
  const template = templates.find((t) => t._id === draft.templateId);
  const gone = new Map((draft.sent ?? []).map((touch) => [touch.offsetDays ?? 0, touch]));

  const toggle = (offset: number, on: boolean) =>
    set(
      "touches",
      on
        ? [...draft.touches, offset]
        : draft.touches.filter((row) => row !== offset)
    );

  const submit = async () => {
    setBusy("save");
    try {
      const result = await save({
        workspaceId: workspace._id,
        campaignId: draft.campaignId,
        title: draft.title,
        date: draft.date,
        startTime: draft.startTime || undefined,
        venue: draft.venue,
        details: draft.details,
        offer: draft.offer,
        link: draft.link,
        templateId: draft.templateId,
        sendHour: draft.sendHour,
        touches: draft.touches,
        audience: isEveryone(draft.audience) &&
          draft.audience.excludeAudienceIds.length === 0 &&
          !draft.audience.segments?.length &&
          !draft.audience.excludeThreads
          ? undefined
          : draft.audience,
        segments: draft.touches.map((offset) => ({
          offset,
          segment: draft.segments[offset] ?? defaultSegment(offset),
        })),
      });
      toast.add({
        title: `${draft.title.trim()} saved`,
        description: draft.templateId
          ? `${result.scheduled} ${result.scheduled === 1 ? "reminder" : "reminders"} scheduled${
              result.passed ? `, ${result.passed} already past` : ""
            }. The desk is writing them now.`
          : "Pick a template to schedule the reminders.",
        type: "success",
      });
      setDraft(null);
    } catch (error) {
      fail("Could not save the event", error);
    } finally {
      setBusy(null);
    }
  };

  const drop = async () => {
    if (!draft.campaignId) return;
    setBusy("remove");
    try {
      await remove({ campaignId: draft.campaignId });
      toast.add({ title: "Event deleted", type: "success" });
      setDraft(null);
      onDeleted?.();
    } catch (error) {
      fail("Could not delete the event", error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? null : setDraft(null))}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{draft.campaignId ? "Edit event" : "New event"}</DialogTitle>
          <DialogDescription>
            The marketing desk writes each message from these details and sends it to the
            guests you pick, in {workspace.timezone}.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="campaign-title">Event</Label>
            <Input
              id="campaign-title"
              value={draft.title}
              maxLength={80}
              placeholder="Event name"
              onChange={(event) => set("title", event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="campaign-date">Day</Label>
              <Input
                id="campaign-date"
                type="date"
                value={draft.date}
                onChange={(event) => event.target.value && set("date", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="campaign-time">Starts at</Label>
              <Input
                id="campaign-time"
                type="time"
                value={draft.startTime}
                onChange={(event) => set("startTime", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="campaign-venue">Where</Label>
              <Input
                id="campaign-venue"
                value={draft.venue}
                maxLength={120}
                placeholder="Where it happens"
                onChange={(event) => set("venue", event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="campaign-details">What it is</Label>
            <Textarea
              id="campaign-details"
              rows={4}
              maxLength={2000}
              value={draft.details}
              placeholder="What is happening, who it is for, what to expect or bring. The desk writes every reminder from this."
              onChange={(event) => set("details", event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="campaign-offer">Offer</Label>
              <Input
                id="campaign-offer"
                value={draft.offer}
                maxLength={200}
                placeholder="Optional — what attendees get"
                onChange={(event) => set("offer", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="campaign-link">Link</Label>
              <Input
                id="campaign-link"
                value={draft.link}
                maxLength={300}
                placeholder="Optional — a booking or map link"
                onChange={(event) => set("link", event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <Label>Who&apos;s invited</Label>
            <AudiencePicker
              value={draft.audience}
              categories={categories}
              onChange={(audience) => set("audience", audience)}
              onValidChange={setAudienceValid}
            />
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Messages</Label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Send at</span>
                <SelectField
                  size="sm"
                  aria-label="Send reminders at"
                  value={String(draft.sendHour)}
                  onValueChange={(next) => set("sendHour", Number(next))}
                  options={HOURS}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              {EVENT_TOUCHES.map((touch) => {
                const date = addDays(draft.date, touch.offset);
                const sentTouch = gone.get(touch.offset);
                const sent = sentTouch !== undefined;
                const passed =
                  !sent &&
                  zonedToInstant(date, draft.sendHour, workspace.timezone) <= now;
                const checked = sent || draft.touches.includes(touch.offset);
                const active = checked && !passed && !sent;
                return (
                  <div
                    key={touch.offset}
                    className={cn(
                      "flex flex-wrap items-center gap-2.5 rounded-md px-2 py-1.5 text-sm",
                      sent || passed ? "text-muted-foreground" : "hover:bg-muted/40"
                    )}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <Checkbox
                        checked={checked && !passed}
                        disabled={sent || passed}
                        onCheckedChange={(on) => toggle(touch.offset, on === true)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="mr-1.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                          {touch.stage}
                        </span>
                        {touch.label}
                        <span className="block text-xs text-muted-foreground">
                          {sentTouch ? GONE_LABEL[sentTouch.status] : passed ? "Already past" : shortDayLabel(date)}
                        </span>
                      </span>
                    </label>
                    {active ? (
                      <SelectField
                        size="sm"
                        aria-label={`Who gets ${touch.label}`}
                        className="w-60"
                        value={draft.segments[touch.offset] ?? defaultSegment(touch.offset)}
                        onValueChange={(value) =>
                          set("segments", { ...draft.segments, [touch.offset]: value as GuestSegment })
                        }
                        options={GUEST_SEGMENTS.filter(
                          (row) => touch.offset > 0 || (row.value !== "attended" && row.value !== "no_show")
                        )}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Template</Label>
            {templates.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No templates yet. Save the event now and pick one once it is written.
              </p>
            ) : (
              <SelectField
                aria-label="Template"
                value={draft.templateId ?? "none"}
                onValueChange={(next) =>
                  set(
                    "templateId",
                    next === "none" ? undefined : (next as Id<"marketingTemplates">)
                  )
                }
                options={[
                  { value: "none", label: "None yet — keep the reminders as drafts" },
                  ...templateOptions(templates),
                ]}
              />
            )}
            {template ? (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm">
                <p className="whitespace-pre-wrap">
                  {previewTemplate(template.body, {
                    business: workspace.name,
                    event: draft.title,
                    date: eventDateLabel(
                      draft.date,
                      draft.startTime || undefined,
                      workspace.locale
                    ),
                    venue: draft.venue,
                    message: "[the desk's line for each reminder]",
                  }, template.examples)}
                </p>
                {!MESSAGE_VARIABLE.test(template.body) ? (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                    <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} className="size-3.5 shrink-0" />
                    It has no <code>{"{{message}}"}</code>, so every reminder says the same
                    thing.
                  </p>
                ) : null}
                {VENUE_VARIABLE.test(template.body) && !draft.venue.trim() ? (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                    <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} className="size-3.5 shrink-0" />
                    It uses <code>{"{{venue}}"}</code> — say where the event is, or it
                    cannot send.
                  </p>
                ) : null}
                {!templateReady(template) ? (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                    <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} className="size-3.5 shrink-0" />
                    {templateBlocker(template)} The reminders cannot send until it is
                    approved.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </DialogBody>

        <DialogFooter className="sm:justify-between">
          {draft.campaignId ? (
            <ConfirmButton
              variant="ghost"
              disabled={busy !== null}
              destructive
              heading="Delete this event?"
              description={`${draft.title.trim() || "The event"}, its guest list and every reminder not sent yet go. What already went out stays on the calendar.`}
              confirmLabel="Delete event"
              onConfirm={drop}
            >
              {busy === "remove" ? <Spinner /> : <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />} Delete event
            </ConfirmButton>
          ) : (
            <span />
          )}
          <Button
            disabled={busy !== null || !audienceValid || !draft.title.trim() || !draft.details.trim()}
            onClick={() => void submit()}
          >
            {busy === "save" ? <Spinner /> : <HugeiconsIcon icon={CalendarCheckIn01Icon} strokeWidth={2} />}
            {draft.templateId ? "Save and schedule" : "Save as draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------ one reminder

/**
 * One reminder: its line, which the owner can change or have rewritten until
 * it goes, and what it came to once it has.
 */
export function TouchDialog({
  campaign,
  touch,
  templates,
  onClose,
}: {
  campaign: Campaign | null;
  touch: Touch | null;
  templates: Template[];
  onClose: () => void;
}) {
  const workspace = useWorkspace();
  const updateMessage = useMarketingMutation(api.marketingCampaigns.updateMessage);
  const rewrite = useMarketingAction(api.marketingAi.rewriteTouches);
  const sendNow = useMarketingMutation(api.marketing.sendEventNow);
  const removeEvent = useMarketingMutation(api.marketing.removeEvent);
  // Null until the owner types, so a rewrite that lands shows straight away.
  const [edited, setEdited] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "write" | "send" | "remove" | null>(null);

  if (!campaign || !touch) return <Dialog open={false} />;

  const pending = isPending(touch);
  const template = templates.find((t) => t._id === touch.templateId);
  const message = edited ?? touch.message ?? "";
  const changed = edited !== null && edited.trim() !== (touch.message ?? "");

  const run = async (
    key: "save" | "write" | "send" | "remove",
    failure: string,
    work: () => Promise<unknown>,
    done?: string,
    close = false
  ) => {
    setBusy(key);
    try {
      await work();
      if (done) toast.add({ title: done, type: "success" });
      if (close) onClose();
    } catch (error) {
      fail(failure, error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {campaign.title} · {touchLabel(touch.offsetDays ?? 0)}
            <Badge variant={STATUS_VARIANT[touch.status]}>
              {statusLabel(touch.status, touch.sentCount)}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            {dayLabel(touch.date)} at {hourLabel(touch.sendHour)} ({workspace.timezone})
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          {pending ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="touch-message">Message</Label>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() =>
                    void run("write", "The desk could not rewrite it", async () => {
                      await rewrite({ campaignId: campaign._id, eventId: touch._id });
                      setEdited(null);
                    })
                  }
                >
                  {busy === "write" ? <Spinner /> : <HugeiconsIcon icon={SparklesIcon} strokeWidth={2} />}
                  {busy === "write" ? "Writing…" : touch.message ? "Rewrite" : "Write it now"}
                </Button>
              </div>
              <Textarea
                id="touch-message"
                rows={3}
                maxLength={400}
                value={message}
                placeholder="The desk writes this from the event's details."
                onChange={(event) => setEdited(event.target.value)}
              />
            </div>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Delivered</dt>
              <dd>
                {touch.status === "sending" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Spinner /> {touch.sentCount} so far
                  </span>
                ) : (
                  `${touch.sentCount} sent${touch.failedCount ? ` · ${touch.failedCount} failed` : ""}`
                )}
              </dd>
              {touch.lastError ? (
                <>
                  <dt className="text-muted-foreground">Last error</dt>
                  <dd className="font-mono text-xs break-all text-destructive">
                    {touch.lastError}
                  </dd>
                </>
              ) : null}
            </dl>
          )}

          {template ? (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
              <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                What a customer reads
              </p>
              <p className="whitespace-pre-wrap">
                {previewTemplate(template.body, {
                  business: workspace.name,
                  event: campaign.title,
                  date: eventDateLabel(campaign.date, campaign.startTime, workspace.locale),
                  venue: campaign.venue,
                  message,
                }, template.examples)}
              </p>
            </div>
          ) : pending ? (
            <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
              <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} className="size-3.5 shrink-0" />
              The event has no template, so this is a draft and will not send.
            </p>
          ) : null}
        </DialogBody>

        {pending ? (
          <DialogFooter className="sm:justify-between">
            <ConfirmButton
              variant="ghost"
              disabled={busy !== null}
              destructive
              heading="Skip this reminder?"
              description={`${touchLabel(touch.offsetDays ?? 0)} will not go out. Add it back by editing the event.`}
              confirmLabel="Skip it"
              onConfirm={() =>
                run(
                  "remove",
                  "Could not skip it",
                  () => removeEvent({ eventId: touch._id }),
                  "Reminder skipped",
                  true
                )
              }
            >
              {busy === "remove" ? <Spinner /> : <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />} Skip this one
            </ConfirmButton>
            <div className="flex flex-wrap gap-2">
              <TestSendButton
                eventId={touch._id}
                disabledReason={
                  changed
                    ? "Save the change first — the test sends what is saved."
                    : template
                      ? templateBlocker(template)
                      : "The event has no template yet."
                }
              />
              {touch.templateId ? (
                <ConfirmButton
                  variant="outline"
                  disabled={busy !== null || changed}
                  title={changed ? "Save the change first" : undefined}
                  heading="Send it now?"
                  description={`${touchLabel(touch.offsetDays ?? 0)} goes to ${segmentLabel(
                    touch.guestSegment ?? defaultSegment(touch.offsetDays ?? 0)
                  ).toLowerCase()} straight away, instead of on ${shortDayLabel(touch.date)}. This cannot be undone.`}
                  confirmLabel="Send now"
                  onConfirm={() =>
                    run(
                      "send",
                      "Could not send it",
                      () => sendNow({ eventId: touch._id }),
                      "Sending now",
                      true
                    )
                  }
                >
                  {busy === "send" ? <Spinner /> : <HugeiconsIcon icon={SentIcon} strokeWidth={2} />} Send now
                </ConfirmButton>

              ) : null}
              <Button
                disabled={busy !== null || !changed || !message.trim()}
                onClick={() =>
                  void run(
                    "save",
                    "Could not save the message",
                    async () => {
                      await updateMessage({ eventId: touch._id, message });
                      setEdited(null);
                    },
                    "Message saved"
                  )
                }
              >
                {busy === "save" ? <Spinner /> : null} Save
              </Button>
            </div>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
