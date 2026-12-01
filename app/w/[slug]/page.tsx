"use client";

import { useState } from "react";
import Link from "next/link";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/workspace-provider";
import { useProgress } from "@/components/onboarding/use-progress";
import { ProgressBar } from "@/components/onboarding/shell";
import { SelectField } from "@/components/select-field";
import { useHourBucket } from "@/components/use-now";
import { useAccess } from "@/components/use-access";
import { moneyIn } from "@/components/billing/plan-bits";
import { DashboardActivityTotals } from "@/components/dashboard-activity-totals";
import {
  ChannelSplit,
  DashboardMessagesChart,
} from "@/components/dashboard-charts";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { DashboardSkeleton } from "@/components/skeletons";
import { StackedBars, type StackedBar } from "@/components/stacked-bars";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowRight01Icon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  RoboticIcon,
  Wallet01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";

const CHANNELS = [
  { key: "whatsapp", label: "WhatsApp", tone: 5 },
  { key: "instagram", label: "Instagram", tone: 2 },
  { key: "messenger", label: "Messenger", tone: 1 },
  { key: "web", label: "Web chat", tone: 3 },
  { key: "telegram", label: "Telegram", tone: 4 },
  { key: "rcs", label: "RCS", tone: 6 },
] as const;

type DailyRow = {
  date: string;
  escalated?: number;
  channels?: Partial<Record<(typeof CHANNELS)[number]["key"], number>>;
};

const dayOf = (date: string, weekday = false) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    ...(weekday ? { weekday: "short" } : {}),
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** Null until the deployment returns per-day channel counts. */
function channelBars(daily: DailyRow[]) {
  if (!daily.length || daily.some((row) => !row.channels)) return null;
  const shown = CHANNELS.filter(
    (channel) =>
      channel.key === "whatsapp" ||
      daily.some((row) => (row.channels?.[channel.key] ?? 0) > 0)
  );
  const days: StackedBar[] = daily.map((row) => ({
    vals: shown.map((channel) => row.channels?.[channel.key] ?? 0),
    esc: row.escalated ?? 0,
    label: dayOf(row.date, true),
    short: dayOf(row.date),
  }));
  return { days, categories: shown.map(({ label, tone }) => ({ label, tone })) };
}

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "14", label: "Last 14 days" },
  { value: "30", label: "Last 30 days" },
];

export default function WorkspaceOverviewPage() {
  const workspace = useWorkspace();
  const base = `/w/${workspace.slug}`;
  const [range, setRange] = useState("14");

  // Convex queries must not read the wall clock, so `now` is an argument.
  // Rounded to the hour, it keeps the query cache key stable.
  const now = useHourBucket();

  const stats = useCachedQuery(api.analytics.dashboard, {
    workspaceId: workspace._id,
    days: Number(range),
    now,
  });
  const agents = useCachedQuery(api.agents.listByWorkspace, {
    workspaceId: workspace._id,
  });
  const { canView } = useAccess();
  const wallet = useCachedQuery(
    api.wallet.summary,
    canView("billing_wallet") ? { workspaceId: workspace._id, now } : "skip"
  );

  /* The setup card below reads the same six steps the /onboarding flow does,
     rather than the four booleans this page used to keep for itself. One
     source means the dashboard can never disagree with the flow about how far
     along a workspace is — and it can show a percentage, which four ticks
     could not. WhatsApp is not in it: a live channel is how customers reach
     the agents, not part of teaching the agents the business, and it has its
     own page in the Inbox section. */
  const { progress, loading: progressLoading } = useProgress();

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6">
      {/* ------------------------------------------------------------ header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            {workspace.name}
          </h1>
          {/* One line, clamped. The tagline is written to be one; the
              description is a paragraph for the agents' system prompt and ran
              to six lines across the top of the dashboard. */}
          {workspace.tagline ? (
            <p className="mt-0.5 line-clamp-1 max-w-2xl text-sm text-muted-foreground">
              {workspace.tagline}
            </p>
          ) : null}
        </div>

        {/* The label was the word "Period" next to a control that already
            reads "Last 14 days". Kept for screen readers only. */}
        <div className="flex items-center gap-2">
          {wallet ? (
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`${base}/billing?tab=wallet`} />}
              aria-label="Wallet balance"
              className={cn(wallet.lowBalance && "text-destructive")}
            >
              <HugeiconsIcon icon={Wallet01Icon} strokeWidth={2} />
              <span className="tabular-nums">
                {moneyIn(wallet.currency)(wallet.balanceMicros)}
              </span>
            </Button>
          ) : null}
          <SelectField
          id="range"
          aria-label="Period"
          value={range}
          onValueChange={setRange}
          options={RANGES}
          />
        </div>
      </header>

      {/* Was a three-line alert at the top of every visit. The same fact
          fits on one line, and the link is the part that matters. */}
      {!workspace.description ? (
        <Alert>
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
          <AlertTitle>
            Agents answer better with a company description —{" "}
            <Link href={`${base}/onboarding/profile`} className="underline">
              add one in step 1
            </Link>
          </AlertTitle>
        </Alert>
      ) : null}

      {stats === undefined ? (
        <DashboardSkeleton tiles={2} />
      ) : (
        <>
          <DashboardActivityTotals daily={stats.daily} totals={stats.totals} previous={stats.previous} />

          {/* ------------------------------------------------------- charts */}
          <section className="grid gap-4 lg:grid-cols-3">
            <DashboardMessagesChart data={stats.daily} windowDays={stats.windowDays} />

            {channelBars(stats.daily) ? (
              <StackedBars
                fluid
                legend
                height={120}
                title="Conversations by channel"
                unit="conversations"
                escLabel="Escalated"
                className="ring-1 ring-foreground/10"
                {...channelBars(stats.daily)!}
              />
            ) : (
            <Card>
              <CardHeader>
                <CardTitle>Channels</CardTitle>
              </CardHeader>
              <CardContent>
                <ChannelSplit
                  whatsapp={stats.channels.whatsapp}
                  instagram={stats.channels.instagram}
                  messenger={stats.channels.messenger}
                  rcs={stats.channels.rcs}
                  telegram={stats.channels.telegram}
                  web={stats.channels.web}
                />
              </CardContent>
            </Card>
            )}
          </section>

          {/* -------------------------------------------- setup and agents */}
          <section className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  Setup
                  <Badge
                    variant={progress.complete ? "secondary" : "outline"}
                  >
                    {progressLoading ? "—" : `${progress.percent}%`}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ProgressBar
                  value={progressLoading ? 0 : progress.percent}
                />
                {/* Each step is one row and the row is the link. It used to be
                    a title, a sentence explaining it and a button beside it —
                    three pieces of text per step to say what a tick, a name
                    and a number say on their own. */}
                <ul className="flex flex-col">
                  {progress.steps.map((step) => (
                    <li key={step.id}>
                      <Link
                        href={`${base}/onboarding/${step.id}`}
                        className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted/60"
                      >
                        {step.ready ? (
                          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2}
                            className="size-4.5 shrink-0 text-primary" />
                        ) : (
                          <HugeiconsIcon icon={CircleIcon} strokeWidth={2} className="size-4.5 shrink-0 text-muted-foreground/50" />
                        )}
                        <span
                          className={cn(
                            "truncate text-sm",
                            step.ready && "text-muted-foreground"
                          )}
                        >
                          {step.title}
                        </span>
                        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                          {progressLoading ? "" : `${step.percent}%`}
                        </span>
                        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} className="size-3.5 shrink-0 text-muted-foreground" />
                      </Link>
                    </li>
                  ))}
                </ul>
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  nativeButton={false}
                  render={<Link href={`${base}/onboarding`} />}
                >
                  {progress.complete
                    ? "Review the setup"
                    : `Continue: ${progress.resume.title}`}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Agents</CardTitle>
              </CardHeader>
              <CardContent>
                {agents === undefined ? (
                  <Spinner />
                ) : agents.length === 0 ? (
                  <div className="flex flex-col items-start gap-2">
                    <p className="text-sm text-muted-foreground">
                      No agents yet.
                    </p>
                    <Button
                      size="lg"
                      nativeButton={false}
                      render={<Link href={`${base}/agents`} />}
                    >
                      <HugeiconsIcon icon={RoboticIcon} strokeWidth={2} /> Create the first agent
                    </Button>
                  </div>
                ) : (
                  <ItemGroup>
                    {agents.slice(0, 5).map((agent) => (
                      <Item key={agent._id} variant="outline">
                        <ItemMedia variant="icon">
                          <HugeiconsIcon icon={RoboticIcon} strokeWidth={2} />
                        </ItemMedia>
                        <ItemContent className="min-w-0">
                          <ItemTitle className="flex min-w-0 items-center gap-2">
                            <span className="truncate">{agent.botName}</span>
                            {/* Only the exception is worth a word. An agent
                                that is live is the normal case and said so
                                five times down this list. */}
                            {agent.status !== "active" ? (
                              <Badge variant="secondary">{agent.status}</Badge>
                            ) : null}
                          </ItemTitle>
                          <ItemDescription className="truncate">
                            {agent.role}
                          </ItemDescription>
                        </ItemContent>
                        {/* Icon-only, with the label on hover: the two words
                            were repeated on every row. */}
                        <div className="flex shrink-0 gap-1">
                          <Button
                            size="icon-lg"
                            variant="outline"
                            aria-label={`Test ${agent.botName}`}
                            title="Test in the playground"
                            nativeButton={false}
                            render={
                              <Link href={`${base}/agents/${agent._id}/test`} />
                            }
                          >
                            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} />
                          </Button>
                          <Button
                            size="icon-lg"
                            variant="ghost"
                            aria-label={`Configure ${agent.botName}`}
                            title="Configure"
                            nativeButton={false}
                            render={
                              <Link href={`${base}/agents/${agent._id}`} />
                            }
                          >
                            <HugeiconsIcon icon={Wrench01Icon} strokeWidth={2} />
                          </Button>
                        </div>
                      </Item>
                    ))}
                  </ItemGroup>
                )}
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
