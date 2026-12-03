"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import { friendlyError } from "@/lib/errors";
import { toast } from "@/components/ui/toast";
import { useCachedQuery } from "@/lib/use-cached-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/workspace-provider";
import { SelectField } from "@/components/select-field";
import {
  ConversationDetail,
  ConversationRow,
} from "@/components/conversation-detail";
import { CrmImportDialog } from "@/components/crm-import-dialog";
import { useSession } from "@/components/use-session";
import { ChannelMark } from "@/components/channel-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ListSkeleton } from "@/components/skeletons";
import {
  ACTIVITY_OPTIONS,
  DEFAULT_FILTERS,
  FILTER_KEYS,
  InboxTabDialog,
  type FilterKey,
  type Filters,
  type SavedTab,
} from "@/components/inbox/inbox-tab-dialog";
import { Spinner } from "@/components/ui/spinner";
import { useHourBucket } from "@/components/use-now";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  BubbleChatIcon,
  Cancel01Icon,
  FilterAddIcon,
  FilterHorizontalIcon,
  PencilEdit02Icon,
  Search01Icon,
  SirenIcon,
} from "@hugeicons/core-free-icons";

const KINDS = ["whatsapp", "web", "instagram", "messenger", "rcs", "telegram"] as const;
const CHANNEL_TYPES = new Set<string>(["all", ...KINDS]);
const isKind = (value: string): value is (typeof KINDS)[number] =>
  (KINDS as readonly string[]).includes(value);

const BUCKETS = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "assigned", label: "Assigned" },
  { value: "unassigned", label: "Unassigned" },
  { value: "closed", label: "Resolved" },
] as const;

/**
 * The two views of the inbox. Same list, same transcript, same composer —
 * Escalations is only the threads an agent has handed to a person, which are
 * the ones somebody on the team owes an answer. They stay in Conversations
 * too, badged, so the everything view still means everything.
 */
type View = "conversations" | "escalations";

const ESCALATION_BUCKETS = BUCKETS.filter(
  (bucket) => bucket.value !== "open" && bucket.value !== "closed"
);

type Bucket = (typeof BUCKETS)[number]["value"];

const PAGE_SIZE = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function activityRange(activity: string, now: number): { since?: number; until?: number } {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  if (activity === "today") return { since: today };
  if (activity === "yesterday") {
    midnight.setDate(midnight.getDate() - 1);
    return { since: midnight.getTime(), until: today };
  }
  if (activity === "7d") return { since: now - 7 * DAY_MS };
  if (activity === "30d") return { since: now - 30 * DAY_MS };
  return {};
}

// ---------------------------------------------------------------------------

export default function ConversationsPage() {
  const workspace = useWorkspace();
  const { me, isAdmin } = useSession();
  const myMemberId = me?.role === "member" ? me.memberId : undefined;
  const agents = useCachedQuery(api.agents.listByWorkspace, {
    workspaceId: workspace._id,
  });

  // ?c=<id> opens straight onto one thread — the Contacts table links here.
  // Read once, as the initial selection: after that the list owns the choice, so
  // clicking another thread is not fighting the URL.
  const params = useSearchParams();
  const requested = params.get("c");
  // ?view=escalations is the Escalations tab. Read from the URL on every
  // render rather than once, because the sidebar's Escalations row links here
  // — and clicking it while already on the inbox has to switch the tab.
  const view: View =
    params.get("view") === "escalations" ? "escalations" : "conversations";
  const router = useRouter();
  const pathname = usePathname();

  const stages = useCachedQuery(api.leads.stageNames, { workspaceId: workspace._id });
  const tags = useCachedQuery(api.leads.listTags, { workspaceId: workspace._id });
  const team = useCachedQuery(api.team.activeForReply, { workspaceId: workspace._id });
  const channels = useCachedQuery(api.channels.inboxChannels, {
    workspaceId: workspace._id,
  });
  const manyChannels = (channels?.length ?? 0) > 1;
  const counts = useCachedQuery(api.conversations.inboxCounts, {
    workspaceId: workspace._id,
  });
  const now = useHourBucket();

  const [agentFilter, setAgentFilter] = useState("all");
  const [pickedStatus, setStatusFilter] = useState<string>("all");
  const [channelFilter, setChannelFilter] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [activityFilter, setActivityFilter] = useState("any");
  const [botsFilter, setBotsFilter] = useState("all");
  const [tabStatus, setTabStatus] = useState("any");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const [selected, setSelected] = useState<Id<"conversations"> | null>(
    requested ? (requested as Id<"conversations">) : null
  );

  const buckets = view === "escalations" ? ESCALATION_BUCKETS : BUCKETS;
  // A status bucket picked on one tab means nothing on the other, and the tab
  // can change from the sidebar without going through switchView — so an
  // Open or Closed picked on Conversations reads as All on Escalations.
  const statusFilter = (
    view === "conversations" || pickedStatus === "assigned" || pickedStatus === "unassigned"
      ? pickedStatus
      : "all"
  ) as Bucket;

  const savedTabs = useCachedQuery(api.inboxTabs.list, { workspaceId: workspace._id });
  const removeTab = useMutation(api.inboxTabs.remove);
  const [tabDialog, setTabDialog] = useState<{ open: boolean; key: number; editing: SavedTab | null }>({
    open: false,
    key: 0,
    editing: null,
  });
  const openTabDialog = (editing: SavedTab | null) =>
    setTabDialog((prev) => ({ open: true, key: prev.key + 1, editing }));

  const current: Filters = {
    status: tabStatus,
    agent: agentFilter,
    channel: channelFilter,
    assignee: assigneeFilter,
    stage: stageFilter,
    tag: tagFilter,
    activity: activityFilter,
    bots: botsFilter,
  };
  const setters: Record<FilterKey, (value: string) => void> = {
    status: setTabStatus,
    agent: setAgentFilter,
    channel: setChannelFilter,
    assignee: setAssigneeFilter,
    stage: setStageFilter,
    tag: setTagFilter,
    activity: setActivityFilter,
    bots: setBotsFilter,
  };
  const applyFilters = (filters: Partial<Filters>) => {
    for (const key of FILTER_KEYS) setters[key](filters[key] ?? DEFAULT_FILTERS[key]);
  };
  const activeTab =
    statusFilter === "all"
      ? savedTabs?.find((tab) =>
          FILTER_KEYS.every((key) => (tab.filters[key] ?? DEFAULT_FILTERS[key]) === current[key])
        )
      : undefined;

  const switchView = (next: View) => {
    setStatusFilter("all");
    router.replace(next === "escalations" ? `${pathname}?view=escalations` : pathname);
  };

  const { results, status, loadMore } = usePaginatedQuery(
    api.conversations.listInbox,
    {
      workspaceId: workspace._id,
      escalations: view === "escalations" || tabStatus === "escalated",
      bucket:
        statusFilter === "all" && (tabStatus === "open" || tabStatus === "unread" || tabStatus === "closed")
          ? tabStatus
          : statusFilter,
      agentId: agentFilter === "all" ? undefined : (agentFilter as Id<"agents">),
      channelType: isKind(channelFilter) ? channelFilter : undefined,
      channelId: CHANNEL_TYPES.has(channelFilter)
        ? undefined
        : (channelFilter as Id<"channels">),
      stageId: stageFilter === "all" ? undefined : (stageFilter as Id<"leadStages">),
      tagId: tagFilter === "all" ? undefined : (tagFilter as Id<"leadTags">),
      assignee:
        assigneeFilter === "all"
          ? undefined
          : assigneeFilter === "me"
            ? myMemberId
            : (assigneeFilter as "unassigned" | "assigned" | Id<"teamMembers">),
      bots: botsFilter === "all" ? undefined : (botsFilter as "hide" | "only"),
      ...activityRange(activityFilter, now),
      search: term || undefined,
    },
    { initialNumItems: PAGE_SIZE }
  );
  const loading =
    status === "LoadingFirstPage" || (results.length === 0 && status !== "Exhausted");

  useEffect(() => {
    if (status === "CanLoadMore" && results.length < PAGE_SIZE) loadMore(PAGE_SIZE);
  }, [status, results.length, loadMore]);

  const narrowed =
    tabStatus !== "any" ||
    agentFilter !== "all" ||
    channelFilter !== "all" ||
    assigneeFilter !== "all" ||
    stageFilter !== "all" ||
    tagFilter !== "all" ||
    activityFilter !== "any" ||
    botsFilter !== "all";
  const filtered = narrowed || term !== "";

  const bucketCount = (bucket: Bucket): number | undefined => {
    if (!counts) return undefined;
    if (view === "escalations") {
      return bucket === "assigned"
        ? counts.escalatedAssigned
        : bucket === "unassigned"
          ? counts.escalatedUnassigned
          : counts.escalated;
    }
    return bucket === "all" ? counts.total : counts[bucket];
  };

  const filterFields = (prefix: string) => (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-agent`} className="text-xs">
          Agent
        </Label>
        <SelectField
          id={`${prefix}-agent`}
          size="sm"
          value={agentFilter}
          onValueChange={setAgentFilter}
          options={[
            { value: "all", label: "All agents" },
            ...(agents ?? []).map((agent) => ({
              value: agent._id as string,
              label: agent.botName,
            })),
          ]}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-assignee`} className="text-xs">
          Assigned to
        </Label>
        <SelectField
          id={`${prefix}-assignee`}
          size="sm"
          value={assigneeFilter}
          onValueChange={setAssigneeFilter}
          options={[
            { value: "all", label: "Anyone" },
            ...(myMemberId ? [{ value: "me", label: "Me" }] : []),
            { value: "assigned", label: "Anyone on the team" },
            { value: "unassigned", label: "Nobody" },
            ...(team ?? [])
              .filter((member) => member._id !== myMemberId)
              .map((member) => ({ value: member._id as string, label: member.name })),
          ]}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-stage`} className="text-xs">
          Lead stage
        </Label>
        <SelectField
          id={`${prefix}-stage`}
          size="sm"
          value={stageFilter}
          onValueChange={setStageFilter}
          options={[
            { value: "all", label: "Any stage" },
            ...(stages ?? []).map((stage) => ({
              value: stage._id as string,
              label: stage.name,
            })),
          ]}
        />
      </div>
      {tags && tags.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${prefix}-tag`} className="text-xs">
            Tag
          </Label>
          <SelectField
            id={`${prefix}-tag`}
            size="sm"
            value={tagFilter}
            onValueChange={setTagFilter}
            options={[
              { value: "all", label: "Any tag" },
              ...tags.map((tag) => ({
                value: tag._id as string,
                label: tag.name,
              })),
            ]}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-activity`} className="text-xs">
          Last message
        </Label>
        <SelectField
          id={`${prefix}-activity`}
          size="sm"
          value={activityFilter}
          onValueChange={setActivityFilter}
          options={ACTIVITY_OPTIONS}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-bots`} className="text-xs">
          Bots
        </Label>
        <SelectField
          id={`${prefix}-bots`}
          size="sm"
          value={botsFilter}
          onValueChange={setBotsFilter}
          options={[
            { value: "all", label: "Include bots" },
            { value: "hide", label: "Hide bots" },
            { value: "only", label: "Only bots" },
          ]}
        />
      </div>
    </>
  );

  // Loads the next page as the end of the list scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || status !== "CanLoadMore") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore(PAGE_SIZE);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [status, loadMore]);

  // A thread opened from a link may be on a later page, so the detail pane
  // shows the pick whether or not the list has reached it.
  const activeId = selected ?? results[0]?._id;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-3 border-b px-4 py-4 sm:px-6">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            {view === "escalations" ? "Escalations" : "Conversations"}
          </h1>
          <p className="mt-1 hidden max-w-2xl text-sm text-muted-foreground sm:block">
            {view === "escalations"
              ? "Threads an agent has handed to your team. Set one back to open, or mark it resolved, once it is dealt with."
              : "Threads across every channel."}
          </p>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-2">
          {manyChannels ? (
            <div
              role="tablist"
              aria-label="Filter by channel"
              className="flex min-w-0 gap-1.5 overflow-x-auto"
            >
              {[{ _id: "all", name: "All channels", type: null, phone: null }, ...(channels ?? [])].map(
                (channel) => {
                  const isActive = channelFilter === channel._id;
                  return (
                    <button
                      key={channel._id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      title={channel.phone ?? undefined}
                      className={cn(
                        "flex h-9 max-w-52 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors",
                        isActive
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "text-muted-foreground hover:bg-muted"
                      )}
                      onClick={() => setChannelFilter(channel._id)}
                    >
                      {channel.type ? (
                        <ChannelMark type={channel.type} size={18} />
                      ) : null}
                      <span className="truncate">{channel.name}</span>
                    </button>
                  );
                }
              )}
            </div>
          ) : null}
          {isAdmin ? <CrmImportDialog /> : null}
        </div>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        {/* Master-detail below lg: the list owns the screen until a thread is
            picked, then hands it over, and the back button in the transcript
            header brings it back. Splitting the viewport instead — a list
            capped at 45vh above a transcript — left a phone with about 230px
            for the transcript once the page header and the thread's own header
            were paid for, which is not enough to read a conversation in. From
            lg up the two panes sit side by side exactly as before. */}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-col border-b lg:w-92 lg:shrink-0 lg:border-b-0 lg:border-r",
            selected ? "hidden lg:flex" : "flex"
          )}
        >
          {/* Above the buckets: it picks the list, they narrow it. No panels —
              both tabs render the one list below. */}
          <Tabs
            value={view}
            onValueChange={(next) => switchView(next as View)}
            className="shrink-0 px-3 pt-3"
          >
            <TabsList className="w-full">
              <TabsTrigger value="conversations">
                <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} /> Conversations
              </TabsTrigger>
              <TabsTrigger value="escalations">
                <HugeiconsIcon icon={SirenIcon} strokeWidth={2} /> Escalations
                {counts?.escalated ? (
                  <span className="rounded-md bg-destructive/10 px-1 py-px text-[11px] text-destructive tabular-nums">
                    {counts.escalated}
                  </span>
                ) : null}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div
            role="tablist"
            aria-label="Filter conversations"
            className="flex shrink-0 gap-1 overflow-x-auto px-3 pt-2 pb-2"
          >
            {buckets.map((bucket) => {
              const isActive = statusFilter === bucket.value;
              const count = bucketCount(bucket.value);
              return (
                <button
                  key={bucket.value}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={cn(
                    "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted"
                  )}
                  onClick={() => {
                    if (activeTab) applyFilters({});
                    setStatusFilter(bucket.value);
                  }}
                >
                  {bucket.label}
                  {/* Workspace-wide counts, so they are left off while a filter
                      narrows the list to something they no longer describe. */}
                  {filtered ? null : (
                    <span
                      className={cn(
                        "rounded-md px-1 py-px text-[11px] tabular-nums",
                        isActive
                          ? "bg-primary/15"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {count === undefined ? "—" : count.toLocaleString()}
                    </span>
                  )}
                </button>
              );
            })}
            {(savedTabs ?? []).map((tab) => {
              const isActive = activeTab?._id === tab._id;
              return (
                <div
                  key={tab._id}
                  className={cn(
                    "group flex shrink-0 items-center rounded-lg text-xs font-medium transition-colors",
                    isActive ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className="max-w-40 cursor-pointer truncate py-1 pr-1 pl-2.5"
                    onClick={() => {
                      setStatusFilter("all");
                      applyFilters(tab.filters);
                    }}
                  >
                    {tab.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit the ${tab.name} tab`}
                    className="cursor-pointer rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-foreground/10 focus-visible:opacity-100"
                    onClick={() => openTabDialog(tab)}
                  >
                    <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={2} className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove the ${tab.name} tab`}
                    className="mr-1 cursor-pointer rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-foreground/10 focus-visible:opacity-100"
                    onClick={() => {
                      if (isActive) applyFilters({});
                      removeTab({ tabId: tab._id }).catch((error) =>
                        toast.add({
                          title: "Could not remove the tab",
                          description: friendlyError(error),
                          type: "error",
                        })
                      );
                    }}
                  >
                    <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-2 px-3 pb-2">
            <div className="relative min-w-0 flex-1">
              <HugeiconsIcon icon={Search01Icon} strokeWidth={2} className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                placeholder="Search contact or message…"
                className="pl-7"
                aria-label="Search conversations"
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            {/* The filters that are not worth a permanent control: most
                workspaces run one channel and never take a thread over by
                hand, so both of these are "all" almost always. The dot is
                there so a list narrowed by them never looks simply empty. */}
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    size="icon-lg"
                    variant="outline"
                    aria-label="More filters"
                    className="relative shrink-0"
                  />
                }
              >
                <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={2} />
                {narrowed ? (
                  <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />
                ) : null}
              </PopoverTrigger>
              <PopoverContent align="end" className="w-60">
                {filterFields("conv")}
                {narrowed ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="self-start"
                    onClick={() => applyFilters({})}
                  >
                    Clear
                  </Button>
                ) : null}
              </PopoverContent>
            </Popover>
            <Button
              size="icon-lg"
              variant="outline"
              aria-label="Save filters as a tab"
              title="Save filters as a tab"
              className="shrink-0"
              onClick={() => openTabDialog(null)}
            >
              <HugeiconsIcon icon={FilterAddIcon} strokeWidth={2} />
            </Button>
            <InboxTabDialog
              key={tabDialog.key}
              open={tabDialog.open}
              onOpenChange={(open) => setTabDialog((prev) => ({ ...prev, open }))}
              workspaceId={workspace._id}
              editing={tabDialog.editing}
              initial={current}
              onSaved={(filters) => {
                setStatusFilter("all");
                applyFilters(filters);
              }}
              agents={agents ?? []}
              channels={channels ?? []}
              team={team ?? []}
              myMemberId={myMemberId}
              stages={stages ?? []}
              tags={tags ?? []}
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="px-3 pb-3">
                <ListSkeleton rows={7} />
              </div>
            ) : results.length === 0 ? (
              <div className="px-3 pb-3">
                <Empty className="border border-dashed">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {view === "escalations" ? <HugeiconsIcon icon={SirenIcon} strokeWidth={2} /> : <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} />}
                    </EmptyMedia>
                    <EmptyTitle>
                      {filtered || statusFilter !== "all"
                        ? "Nothing matches"
                        : view === "escalations"
                          ? "No escalations"
                          : "No conversations"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {filtered || statusFilter !== "all"
                        ? "Try a different search term or filter."
                        : view === "escalations"
                          ? "When an agent hands a conversation to your team, it waits here until somebody sets it back to open or closes it."
                          : "Test an agent in the web playground or send a WhatsApp message to a connected number."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            ) : (
              <div className="divide-y">
                {results.map((row) => (
                  <ConversationRow
                    key={row._id}
                    row={row}
                    active={row._id === activeId}
                    showStatus={view === "conversations"}
                    showChannel={manyChannels}
                    onSelect={() => setSelected(row._id)}
                  />
                ))}
                <div ref={sentinel} className="flex justify-center py-3">
                  {status === "LoadingMore" ? <Spinner /> : null}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Detail */}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            selected ? "flex" : "hidden lg:flex"
          )}
        >
          {!activeId ? (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
              {loading ? null : "Select a conversation to read the transcript."}
            </div>
          ) : (
            <ConversationDetail
              key={activeId}
              conversationId={activeId}
              workspaceId={workspace._id}
              agents={agents}
              onDeleted={() => setSelected(null)}
              onBack={() => setSelected(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
