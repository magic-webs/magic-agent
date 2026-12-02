"use client";

import { useState } from "react";
import Link from "next/link";
import {
  useAction,
  useMutation,
  usePaginatedQuery,
} from "convex/react";
import { useCachedQuery } from "@/lib/use-cached-query";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import {
  APPROVAL_LIMIT_MICROS,
  LIVE_STATUSES,
  MAX_EXTRA_AGENTS,
  agentsNeeded,
  extrasNeeded,
  isPerAgent,
  isValidGstin,
  planLine,
  quote,
  unlockedLine,
  type AgentCounts,
} from "@/convex/lib/plans";
import { useWorkspace } from "@/components/workspace-provider";
import { useHourBucket } from "@/components/use-now";
import { CheckoutClosed, openCheckout } from "@/components/billing/checkout";
import {
  AccessBadge,
  IncludedAgents,
  ListPrice,
  PlanFeatures,
  SaveBadge,
  StrikePrice,
  daysFrom,
  formatDay,
  moneyIn,
  subscriptionLabel,
  useMoney,
} from "@/components/billing/plan-bits";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toast } from "@/components/ui/toast";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowRight02Icon,
  Download01Icon,
  FloppyDiskIcon,
  Invoice01Icon,
  MinusSignIcon,
  PlusSignIcon,
  RoboticIcon,
  RotateClockwiseIcon,
  Tick02Icon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";

type Overview = FunctionReturnType<typeof api.subscriptions.overview>;
type Enabled = Extract<Overview, { enabled: true }>;
type Plan = Enabled["plans"][number];
type Profile = Pick<
  Enabled["account"],
  | "billingName"
  | "gstin"
  | "billingEmail"
  | "billingPhone"
  | "billingAddress"
  | "billingState"
>;

const PAGE = 20;
/** Razorpay's "authenticated" and "active": a subscription that grants the plan. */
const LIVE = new Set(LIVE_STATUSES);
/** Still being charged, or being retried — what the company pays, and can cancel. */
const CHARGING = new Set([...LIVE_STATUSES, "pending", "halted"]);

const WALLET_STATUS: Record<string, string> = {
  authenticated: "Wallet",
  active: "Wallet",
  pending: "Wallet · waiting for a top-up",
  halted: "Wallet · stopped, balance too low",
};

const agents = (count: number) =>
  `${count} ${count === 1 ? "agent" : "agents"}`;

/**
 * Checkout closed by the person is a choice, not a failure: it is said
 * plainly, without the error styling.
 */
function report(title: string, error: unknown) {
  if (error instanceof CheckoutClosed) {
    toast.add({
      title: "Payment not completed",
      description:
        "The Razorpay window was closed before it finished. Nothing has changed.",
    });
    return;
  }
  toast.add({ title, description: friendlyError(error), type: "error" });
}

/**
 * The platform fee: which plan the workspace is on, what it pays each
 * month, the seats it is using, and the way to change any of it.
 *
 * Everything that spends money is the workspace's own login's call (or an
 * administrator's); a human agent sees the same page read-only.
 */
export function PlanTab() {
  const workspace = useWorkspace();
  const now = useHourBucket();
  const data = useCachedQuery(api.subscriptions.overview, {
    workspaceId: workspace._id,
    now,
  });

  if (data === undefined) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Spinner /> Loading your plan…
      </div>
    );
  }

  if (!data.enabled) {
    return (
      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Invoice01Icon} strokeWidth={2} />
          </EmptyMedia>
          <EmptyTitle>
            Plans aren&apos;t switched on for this platform yet
          </EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  const profile: Profile = {
    billingName: data.account.billingName,
    gstin: data.account.gstin,
    billingEmail: data.account.billingEmail,
    billingPhone: data.account.billingPhone,
    billingAddress: data.account.billingAddress,
    billingState: data.account.billingState,
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <StatusCard data={data} now={now} />
        <SeatsCard data={data} />
      </div>

      {data.account.mode === "manual" ? (
        <Alert>
          <HugeiconsIcon icon={Invoice01Icon} strokeWidth={2} />
          <AlertTitle>Your plan is billed by arrangement</AlertTitle>
          <AlertDescription>
            {data.account.manualPaidThrough
              ? `It is paid up to ${formatDay(data.account.manualPaidThrough)}. `
              : ""}
            To keep the dashboard open after that, subscribe below and pay by
            card.
            {data.access.state === "active" && data.account.manualPaidThrough
              ? " Nothing is charged until the arranged period ends."
              : ""}
          </AlertDescription>
        </Alert>
      ) : null}

      {!data.isOwner ? (
        <Alert>
          <HugeiconsIcon icon={Invoice01Icon} strokeWidth={2} />
          <AlertTitle>
            You can view the plan but not change it
          </AlertTitle>
          <AlertDescription>
            You can see what the workspace is on and what it pays. Ask whoever
            manages the account to change the plan or add extra agents.
          </AlertDescription>
        </Alert>
      ) : (
        // Keyed on what the account is on, so a switch that lands resets the
        // picker to the new plan rather than leaving the old choice in it.
        <PlanPicker
          key={`${data.plan?._id ?? ""}:${data.account.extraAgents}:${data.account.agents?.ai ?? ""}:${data.account.agents?.human ?? ""}:${data.subscription?._id ?? ""}`}
          data={data}
        />
      )}

      {/* Keyed on the saved values, so the form starts from what is stored
          and resets after a save — no effect copying the query into state. */}
      <BillingDetails
        key={JSON.stringify(profile)}
        saved={profile}
        canEdit={data.isOwner}
        indian={data.pricing.currency === "INR"}
      />

      <PaymentHistory profile={profile} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Where the account stands
// ---------------------------------------------------------------------------

type KeyDate = { label: string; at: number; danger?: boolean };

/** The dates worth knowing: when the trial ends, the next charge, the lock. */
function keyDates(data: Enabled): KeyDate[] {
  const { access, subscription, account } = data;
  const rows: KeyDate[] = [];

  if (access.state === "trial" && access.until) {
    rows.push({ label: "Free trial ends", at: access.until });
  }
  if (access.state === "grace" && access.until) {
    rows.push({ label: "Dashboard locks", at: access.until, danger: true });
  }
  if (account.mode === "manual") {
    if (account.manualPaidThrough) {
      rows.push({ label: "Paid up to", at: account.manualPaidThrough });
    }
    return rows;
  }
  if (!subscription) return rows;

  const next =
    subscription.chargeAt ?? subscription.currentEnd ?? subscription.startAt;
  const end =
    subscription.currentEnd ?? subscription.chargeAt ?? subscription.startAt;
  if (LIVE.has(subscription.status)) {
    if (subscription.cancelAtCycleEnd) {
      if (end) rows.push({ label: "Ends on", at: end });
    } else if (next) {
      rows.push({
        // Authorised during a trial or a paid month, and not charged yet.
        label: subscription.paidCount === 0 ? "First charge" : "Renews on",
        at: next,
      });
    }
  } else if (
    !CHARGING.has(subscription.status) &&
    access.state === "active" &&
    access.until
  ) {
    // Cancelled, and running on to the end of the month it paid for.
    rows.push({ label: "Ends on", at: access.until });
  }
  return rows;
}

function StatusCard({ data, now }: { data: Enabled; now: number }) {
  const { money } = useMoney(useWorkspace()._id);
  const workspace = useWorkspace();
  const cancelSubscription = useAction(api.razorpay.cancelSubscription);
  const refresh = useAction(api.razorpay.refresh);
  const [busy, setBusy] = useState<"cancel" | "refresh" | null>(null);
  const [confirming, setConfirming] = useState(false);

  const { access, plan, subscription, pending, account, quote: priced } = data;
  const manual = account.mode === "manual";
  const charging =
    subscription && CHARGING.has(subscription.status) ? subscription : null;
  const cancellable =
    data.isOwner && !manual && charging !== null && !charging.cancelAtCycleEnd;
  // Cancelling runs a charged month to its end; one that has not charged yet
  // — authorised during a trial — stops at once. Said before, not after.
  const charged = (charging?.paidCount ?? 0) > 0;
  const runsToEnd = charging?.status === "active" && charged;
  const periodEnd = charging?.currentEnd ?? charging?.chargeAt ?? null;
  const pendingPlan = pending
    ? data.plans.find((row) => row._id === pending.planId)
    : null;
  const dates = keyDates(data);
  const lowForRenewal =
    charging?.source === "wallet" &&
    !charging.cancelAtCycleEnd &&
    data.walletMicros < charging.subtotalMicros;

  const monthly = charging
    ? {
        subtotal: charging.subtotalMicros,
        gst: charging.gstMicros,
        gstLabel: "GST",
        total: charging.totalMicros,
      }
    : priced
      ? {
          subtotal: priced.subtotalMicros,
          gst: priced.gstMicros,
          gstLabel: `GST ${priced.gstPercent}%`,
          total: priced.totalMicros,
        }
      : null;
  const extras = charging?.extraAgents ?? account.extraAgents;
  const bought = charging ? charging.agents : account.agents;

  const cancel = async () => {
    setBusy("cancel");
    try {
      const result = await cancelSubscription({ workspaceId: workspace._id });
      setConfirming(false);
      toast.add({
        title:
          result.atCycleEnd && periodEnd
            ? `Your plan ends on ${formatDay(periodEnd)}`
            : "Your plan is cancelled",
        description: result.atCycleEnd
          ? "Nothing more is charged. Everything stays open until then."
          : "Nothing more is charged.",
        type: "success",
      });
    } catch (error) {
      report("Could not cancel the plan", error);
    } finally {
      setBusy(null);
    }
  };

  const checkAgain = async () => {
    setBusy("refresh");
    try {
      await refresh({ workspaceId: workspace._id });
      toast.add({
        title: "Checked with Razorpay",
        description: "This page now shows what Razorpay has on record.",
        type: "success",
      });
    } catch (error) {
      report("Could not check with Razorpay", error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {plan ? `${plan.name} plan` : "No plan yet"}
          <AccessBadge access={access} />
        </CardTitle>
        {access.state === "grace" || access.state === "locked" ? (
          <CardDescription>{access.reason}</CardDescription>
        ) : null}
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-4">
        {!manual && monthly ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">
              {charging?.source === "wallet"
                ? "Taken from your wallet each month"
                : charging
                  ? "What you pay each month"
                  : "What this plan costs each month"}
            </p>
            <p className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="font-heading text-4xl leading-none font-semibold tracking-tight tabular-nums">
                {money(monthly.total)}
              </span>
              {monthly.gst > 0 ? (
                <span className="text-sm text-muted-foreground">with GST</span>
              ) : null}
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {planLine(
                plan?.name ?? "Platform",
                extras,
                plan && isPerAgent(plan) ? bought : null
              )}{" "}
              {money(monthly.subtotal)}
              {monthly.gst > 0
                ? ` · ${monthly.gstLabel} ${money(monthly.gst)}`
                : ""}
            </p>
          </div>
        ) : null}

        {plan ? (
          <IncludedAgents
            plan={plan}
            seat={
              priced
                ? {
                    priceMicros: priced.seatMicros,
                    listMicros: priced.seatListMicros,
                    currency: data.pricing.currency,
                    taxed: data.pricing.gstPercent > 0,
                  }
                : undefined
            }
          />
        ) : null}

        {lowForRenewal && charging ? (
          <Alert>
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
            <AlertTitle>The wallet won&apos;t cover the next renewal</AlertTitle>
            <AlertDescription>
              It holds {money(data.walletMicros)}, and the plan takes{" "}
              {money(charging.subtotalMicros)}
              {periodEnd ? ` on ${formatDay(periodEnd)}` : ""}. Top up on the
              Wallet tab, or turn on auto-recharge to have it topped up then.
            </AlertDescription>
          </Alert>
        ) : null}

        {pending ? (
          <Alert>
            <HugeiconsIcon icon={RotateClockwiseIcon} strokeWidth={2} />
            <AlertTitle>A checkout hasn&apos;t been authorised yet</AlertTitle>
            <AlertDescription>
              {pendingPlan
                ? `The ${planLine(pendingPlan.name, pending.extraAgents, pending.agents)}`
                : "A plan"}{" "}
              was started {daysFrom(pending.createdAt, now)} and Razorpay
              hasn&apos;t confirmed it.
              {data.isOwner
                ? " If you finished it, check again; otherwise pick the plan below to start over."
                : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {dates.length > 0 || charging ? (
          <dl className="mt-auto grid gap-3 border-t pt-4 sm:grid-cols-2">
            {dates.map((row) => (
              <div key={row.label} className="flex flex-col gap-0.5">
                <dt className="text-xs tracking-wide text-muted-foreground uppercase">
                  {row.label}
                </dt>
                <dd
                  className={cn(
                    "text-sm font-medium",
                    row.danger && "text-destructive"
                  )}
                >
                  {formatDay(row.at)}{" "}
                  <span className="font-normal text-muted-foreground">
                    · {daysFrom(row.at, now)}
                  </span>
                </dd>
              </div>
            ))}
            {charging ? (
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs tracking-wide text-muted-foreground uppercase">
                  {charging.source === "wallet" ? "Pays from" : "Autopay"}
                </dt>
                <dd className="text-sm font-medium">
                  {charging.source === "wallet"
                    ? (WALLET_STATUS[charging.status] ??
                      subscriptionLabel(charging.status))
                    : subscriptionLabel(charging.status)}
                  {charging.cancelAtCycleEnd ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · cancelled at period end
                    </span>
                  ) : null}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </CardContent>

      {data.isOwner && (cancellable || pending) ? (
        <CardFooter className="flex flex-wrap justify-end gap-2">
          {pending ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={checkAgain}
            >
              {busy === "refresh" ? <Spinner /> : <HugeiconsIcon icon={RotateClockwiseIcon} strokeWidth={2} />} Check
              again
            </Button>
          ) : null}
          {cancellable ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirming(true)}
            >
              Cancel plan
            </Button>
          ) : null}
        </CardFooter>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel your plan?</AlertDialogTitle>
            <AlertDialogDescription>
              {runsToEnd && periodEnd
                ? `Nothing more is charged. The month you've paid for runs to its end, on ${formatDay(periodEnd)}; after that the dashboard locks, apart from Billing, until a plan is active again.`
                : !charged
                  ? "It hasn't charged yet, so it stops straight away and nothing is charged. If your free trial has already ended, the dashboard locks, apart from Billing, until a plan is active again."
                  : "It stops straight away and nothing more is charged. Once the time you've paid for is up, the dashboard locks, apart from Billing, until a plan is active again."}{" "}
              Your agents keep answering customers either way.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "cancel"}>
              Keep my plan
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy === "cancel"}
              onClick={cancel}
            >
              {busy === "cancel" ? <Spinner /> : null} Cancel plan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Seats
// ---------------------------------------------------------------------------

function SeatsCard({ data }: { data: Enabled }) {
  const workspace = useWorkspace();
  const base = `/w/${workspace.slug}`;
  const { seats, used, plan } = data;
  const perAgent = plan !== null && isPerAgent(plan);

  const rows = seats
    ? [
        {
          icon: RoboticIcon,
          label: "Custom agents live",
          used: used.ai,
          of: seats.ai.included,
          noun: perAgent ? "paid for" : "included",
        },
        {
          icon: UserIcon,
          label: "Human agents with a login",
          used: used.human,
          of: seats.human.included,
          noun: perAgent ? "paid for" : "included",
        },
        ...(perAgent
          ? []
          : [
              {
                icon: UserGroupIcon,
                label: "Extra agents in use",
                used: seats.extra.used,
                of: seats.extra.bought,
                noun: "bought",
              },
            ]),
      ]
    : [];

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Agents on your plan</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {seats && plan ? (
          <>
            {seats.over > 0 ? (
              <Alert variant="destructive">
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
                <AlertTitle>
                  You&apos;re over your plan by {agents(seats.over)}
                </AlertTitle>
                <AlertDescription>
                  More agents are live than the {plan.name} plan
                  {perAgent ? " is paid for" : " and its extra agents cover"}.
                  Pause a custom agent or revoke a human agent&apos;s login,{" "}
                  {data.isOwner
                    ? "or add agents below."
                    : "or ask whoever manages the account to add agents."}
                </AlertDescription>
              </Alert>
            ) : null}

            <ul className="flex flex-col gap-3">
              {rows.map((row) => {
                const Icon = row.icon;
                const over = row.used > row.of;
                const share =
                  row.of > 0
                    ? Math.min(1, row.used / row.of)
                    : row.used > 0
                      ? 1
                      : 0;
                return (
                  <li key={row.label} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <HugeiconsIcon icon={Icon} strokeWidth={2} className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{row.label}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">
                        <span className="font-medium">{row.used}</span>
                        <span className="text-muted-foreground">
                          {" "}
                          of {row.of} {row.noun}
                        </span>
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`${row.used} of ${row.of}`}
                    >
                      <div
                        className={cn(
                          "h-full rounded-full",
                          over
                            ? row.noun === "bought"
                              ? "bg-destructive"
                              : "bg-amber-500"
                            : "bg-primary"
                        )}
                        style={{ width: `${share * 100}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            There is no plan to measure against yet.
          </p>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={`${base}/agents`} />}
        >
          Agents <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} />
        </Button>
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={`${base}/team`} />}
        >
          Team <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} />
        </Button>
      </CardFooter>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Choosing a plan
// ---------------------------------------------------------------------------

function PlanPicker({ data }: { data: Enabled }) {
  const { money } = useMoney(useWorkspace()._id);
  const workspace = useWorkspace();
  const startSubscription = useAction(api.razorpay.startSubscription);
  const confirmSubscription = useAction(api.razorpay.confirmSubscription);
  const startWalletPlan = useMutation(api.walletPlans.start);
  const { plans, plan: current, subscription, account, used } = data;
  const live =
    subscription && LIVE.has(subscription.status) ? subscription : null;
  const [chosenPayment, setPayWith] = useState<"wallet" | "razorpay">(
    live?.source ?? (data.walletMicros > 0 ? "wallet" : "razorpay")
  );
  const payWith = data.planPayment ?? chosenPayment;

  // Enough extras to keep everything that is live now, and never fewer than
  // the account already pays for — a smaller plan should not strand anyone.
  const suggested = (plan: Plan) =>
    Math.min(
      MAX_EXTRA_AGENTS,
      Math.max(account.extraAgents, extrasNeeded(plan, used))
    );
  const initial =
    plans.find((row) => row._id === (live?.planId ?? current?._id)) ??
    plans.find((row) => row.highlighted) ??
    plans[0] ??
    null;

  // Enough of each kind to keep everything live, and never fewer than the
  // account already pays for.
  const suggestedAgents = (plan: Plan): AgentCounts => {
    const needed = agentsNeeded(plan, used);
    const paid = plan._id === current?._id ? account.agents : null;
    return {
      ai: Math.min(MAX_EXTRA_AGENTS, Math.max(paid?.ai ?? 0, needed.ai)),
      human: Math.min(MAX_EXTRA_AGENTS, Math.max(paid?.human ?? 0, needed.human)),
    };
  };

  const [chosenId, setChosenId] = useState(initial?._id ?? null);
  const [extras, setExtras] = useState(() =>
    initial ? suggested(initial) : 0
  );
  const [counts, setCounts] = useState<AgentCounts>(() =>
    initial ? suggestedAgents(initial) : { ai: 0, human: 0 }
  );
  const [busy, setBusy] = useState(false);

  const chosen = plans.find((row) => row._id === chosenId) ?? null;

  if (!chosen) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Choose a plan</CardTitle>
          <CardDescription>
            No plans are on sale yet. Get in touch and we&apos;ll set one up.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const pick = (plan: Plan) => {
    setChosenId(plan._id);
    setExtras(suggested(plan));
    setCounts(suggestedAgents(plan));
  };

  const perAgent = isPerAgent(chosen);
  const neededAgents = agentsNeeded(chosen, used);
  const needed = perAgent
    ? neededAgents.ai + neededAgents.human
    : extrasNeeded(chosen, used);
  const stranded = perAgent
    ? Math.max(0, neededAgents.ai - counts.ai) +
      Math.max(0, neededAgents.human - counts.human)
    : Math.max(0, needed - extras);
  const summary = quote({
    plan: chosen,
    extraAgents: extras,
    agents: counts,
    settings: data.pricing,
    account: data.accountPricing,
  });
  const taxed = data.pricing.gstPercent > 0;
  const seat = {
    priceMicros: summary.seatMicros,
    listMicros: summary.seatListMicros,
    currency: data.pricing.currency,
    taxed: data.pricing.gstPercent > 0,
  };

  const same =
    live !== null &&
    live.source === payWith &&
    live.planId === chosen._id &&
    (perAgent
      ? (live.agents?.ai ?? 0) === counts.ai &&
        (live.agents?.human ?? 0) === counts.human
      : live.extraAgents === extras);
  const empty = perAgent && counts.ai < 1;
  const unchanged = same && !live.cancelAtCycleEnd;
  const label = !live
    ? "Subscribe"
    : same
      ? "Keep this plan"
      : "Switch to this plan";

  // Where the new subscription starts charging, worked out by the server
  // with the rule the checkout is created with.
  const startsLater = data.nextStartAt;
  const fromWallet = payWith === "wallet";
  const walletShort = data.walletMicros < summary.subtotalMicros;
  const payable = fromWallet
    ? !walletShort || startsLater !== null
    : data.razorpayKeyId !== null;

  const subscribe = async () => {
    setBusy(true);
    try {
      if (fromWallet) {
        const { startAt } = await startWalletPlan({
          workspaceId: workspace._id,
          planId: chosen._id,
          extraAgents: perAgent ? 0 : extras,
          agents: perAgent ? counts : undefined,
        });
        toast.add({
          title: live
            ? `Switched to the ${chosen.name} plan`
            : `You're on the ${chosen.name} plan`,
          description: startAt
            ? `Its limits apply now. ${money(summary.subtotalMicros)} comes out of the wallet on ${formatDay(startAt)}, and each month after.`
            : `Its limits apply now. ${money(summary.subtotalMicros)} came out of the wallet, and it renews from the wallet each month.`,
          type: "success",
        });
        return;
      }
      const options = await startSubscription({
        workspaceId: workspace._id,
        planId: chosen._id,
        extraAgents: perAgent ? 0 : extras,
        agents: perAgent ? counts : undefined,
      });
      const response = await openCheckout(options);
      const razorpaySubscriptionId =
        response.razorpay_subscription_id ??
        (options.kind === "subscription" ? options.subscriptionId : undefined);
      if (!razorpaySubscriptionId) {
        throw new Error(
          "Razorpay did not say which subscription was authorised."
        );
      }
      await confirmSubscription({
        workspaceId: workspace._id,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpaySubscriptionId,
        razorpaySignature: response.razorpay_signature,
      });
      const startAt = options.kind === "subscription" ? options.startAt : null;
      toast.add({
        title: live
          ? `Switched to the ${chosen.name} plan`
          : `You're on the ${chosen.name} plan`,
        description: startAt
          ? `Its limits apply now. Nothing is charged until ${formatDay(startAt)}, and the small authorisation charge is refunded.`
          : "Its limits apply now, and Razorpay charges it each month from here.",
        type: "success",
      });
    } catch (error) {
      report("Could not start the plan", error);
    } finally {
      setBusy(false);
    }
  };

  const planMoney = moneyIn(data.pricing.currency);
  // What each card shows: the plan's price after this account's own
  // discount, struck from its list price. A fixed amount comes off the
  // month, not each agent, so a per-agent card shows it in the summary only.
  const cardPrice = (plan: (typeof plans)[number]) => {
    if (plan.perAgent) {
      const percent = data.accountPricing.discountFixedMicros
        ? 0
        : Math.min(100, Math.max(0, data.accountPricing.discountPercent ?? 0));
      const base = plan.perAgent.aiMicros;
      return {
        price: Math.round(base * (1 - percent / 100)),
        list: Math.max(plan.perAgent.aiListMicros, base),
        yours: percent > 0,
      };
    }
    const priced = quote({
      plan,
      extraAgents: 0,
      settings: data.pricing,
      account: data.accountPricing,
    });
    return {
      price: priced.planMicros,
      list: priced.planListMicros,
      yours: priced.discountMicros > 0,
    };
  };
  const discounted = plans.some((plan) => {
    const { price, list } = cardPrice(plan);
    return list > price;
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{live ? "Change your plan" : "Choose a plan"}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div
          role="radiogroup"
          aria-label="Plans"
          className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
        >
          {plans.map((plan) => {
            const selected = plan._id === chosen._id;
            const isCurrent = live !== null && plan._id === current?._id;
            const { price, list, yours } = cardPrice(plan);
            return (
              // The plan's name is the radio, stretched over the whole card,
              // so the agents box can sit above it and open on its own. Each
              // card spans three rows of the grid, so the agents box and the
              // features line up across cards whatever wraps above them.
              <div
                key={plan._id}
                className={cn(
                  "relative row-span-3 grid min-w-0 grid-rows-subgrid gap-5 rounded-2xl border bg-card p-5 shadow-xs transition-[border-color,background-color,box-shadow] duration-200 ease-out hover:border-foreground/20 hover:shadow-md has-[[role=radio]:focus-visible]:ring-3 has-[[role=radio]:focus-visible]:ring-ring/50 sm:p-6",
                  plan.highlighted && !selected && "border-primary/40",
                  selected &&
                    "border-primary bg-primary/[0.04] shadow-md ring-1 ring-primary hover:border-primary"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute top-5 right-5 flex size-5 items-center justify-center rounded-full border-2 transition-colors duration-150 sm:top-6 sm:right-6",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/30"
                  )}
                >
                  {selected ? (
                    <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-3" />
                  ) : null}
                </span>
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2 pr-8">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => pick(plan)}
                      className="cursor-pointer text-left font-heading text-lg font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl"
                    >
                      {plan.name}
                    </button>
                    {plan.highlighted ? <Badge>Most popular</Badge> : null}
                    {isCurrent ? (
                      <Badge variant="outline">Current</Badge>
                    ) : null}
                    {plan.status === "hidden" ? (
                      <Badge variant="secondary">No longer on sale</Badge>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-1">
                    {list > price ? (
                      <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-sm tabular-nums">
                        <ListPrice micros={list} money={planMoney} animate />
                        <SaveBadge priceMicros={price} listMicros={list} animate />
                        {yours ? (
                          <Badge
                            variant="outline"
                            className="animate-save-in border-emerald-500/30 text-emerald-700 motion-reduce:animate-none dark:text-emerald-300"
                          >
                            Your discount
                          </Badge>
                        ) : null}
                      </div>
                    ) : discounted ? (
                      <div aria-hidden className="h-5" />
                    ) : null}
                    <p className="flex flex-wrap items-baseline gap-x-1.5">
                      <span className="font-heading text-4xl font-semibold tracking-tight tabular-nums">
                        {planMoney(price)}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {plan.perAgent ? "/ AI agent a month" : "/ month"}
                        {taxed ? " + GST" : ""}
                      </span>
                    </p>
                  </div>
                  {plan.description ? (
                    <p className="text-sm text-muted-foreground">
                      {plan.description}
                    </p>
                  ) : null}
                </div>
                <IncludedAgents
                  plan={plan}
                  seat={seat}
                  selected={selected}
                  className="relative z-10"
                />
                <PlanFeatures
                  features={plan.features}
                  className={selected ? undefined : "text-muted-foreground"}
                />
              </div>
            );
          })}
        </div>

        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          {/* ------------------------------------------------- agents */}
          <div className="flex min-w-0 flex-col gap-3 self-start rounded-lg border p-4">
            {perAgent && summary.perAgent ? (
              <>
                <CountStepper
                  id="ai-agents"
                  icon={RoboticIcon}
                  label="AI agents"
                  noun="AI agent"
                  value={counts.ai}
                  line={summary.perAgent.ai}
                  currency={data.pricing.currency}
                  taxed={taxed}
                  disabled={busy}
                  onChange={(ai) => setCounts((prev) => ({ ...prev, ai }))}
                />
                <p className="-mt-1 text-xs text-muted-foreground">
                  {unlockedLine(counts.ai)}
                </p>
                <CountStepper
                  id="human-agents"
                  icon={UserIcon}
                  label={
                    chosen.includedHumanAgents > 0
                      ? `Human agents beyond the ${chosen.includedHumanAgents} included`
                      : "Human agents"
                  }
                  noun="human agent"
                  value={counts.human}
                  line={summary.perAgent.human}
                  currency={data.pricing.currency}
                  taxed={taxed}
                  disabled={busy}
                  onChange={(human) => setCounts((prev) => ({ ...prev, human }))}
                />
              </>
            ) : (
              <CountStepper
                id="extra-agents"
                icon={UserGroupIcon}
                label="Extra agents"
                noun="extra agent"
                value={extras}
                line={{
                  priceMicros: summary.seatMicros,
                  listMicros: summary.seatListMicros,
                }}
                currency={data.pricing.currency}
                taxed={taxed}
                disabled={busy}
                onChange={setExtras}
              />
            )}
            {needed > 0 ? (
              <p className="text-xs text-muted-foreground">
                {perAgent
                  ? `What is live now needs ${neededAgents.ai} AI and ${neededAgents.human} human ${neededAgents.human === 1 ? "agent" : "agents"} on ${chosen.name}.`
                  : `What is live now needs ${needed} extra ${needed === 1 ? "agent" : "agents"} on ${chosen.name}.`}
              </p>
            ) : null}
            {stranded > 0 ? (
              <Alert variant="destructive">
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
                <AlertTitle>
                  {stranded === 1
                    ? "1 agent that is live now won't fit"
                    : `${stranded} agents that are live now won't fit`}
                </AlertTitle>
                <AlertDescription>
                  You can still go ahead. Afterwards, pause custom agents or
                  revoke logins until you are within the plan — or add{" "}
                  {stranded === 1
                    ? perAgent
                      ? "an agent"
                      : "an extra agent"
                    : `${stranded} more ${perAgent ? "agents" : "extra agents"}`}{" "}
                  here.
                </AlertDescription>
              </Alert>
            ) : null}
          </div>

          {/* ------------------------------------------------ summary */}
          <div className="flex min-w-0 flex-col gap-3 rounded-lg border bg-muted/30 p-4">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">
              Each month
            </p>
            <dl className="flex flex-col gap-1.5 text-sm">
              {!perAgent || summary.planMicros + summary.discountMicros > 0 ? (
                <SummaryRow
                  label={`${chosen.name} plan`}
                  value={money(summary.planMicros + summary.discountMicros)}
                />
              ) : null}
              {summary.perAgent
                ? agentRows(summary.perAgent).map((row) => (
                    <SummaryRow
                      key={row.key}
                      label={`${row.label} × ${money(row.priceMicros)}`}
                      value={money(row.totalMicros)}
                    />
                  ))
                : null}
              {summary.discountMicros > 0 ? (
                <SummaryRow
                  label={
                    summary.discountKind === "percent"
                      ? `Your discount (${summary.discountPercent}%)`
                      : "Your discount"
                  }
                  value={`−${money(summary.discountMicros)}`}
                  className="text-emerald-700 dark:text-emerald-400"
                />
              ) : null}
              {summary.extraAgents > 0 ? (
                <SummaryRow
                  label={`${summary.extraAgents} extra ${summary.extraAgents === 1 ? "agent" : "agents"} × ${money(summary.seatMicros)}`}
                  value={money(summary.seatsMicros)}
                />
              ) : null}
              <SummaryRow
                label="Subtotal"
                value={money(summary.subtotalMicros)}
                className="border-t pt-1.5"
              />
              {summary.gstMicros > 0 ? (
                <SummaryRow
                  label={`GST ${summary.gstPercent}%`}
                  value={money(summary.gstMicros)}
                />
              ) : null}
              <div className="flex items-baseline justify-between gap-3 border-t pt-1.5">
                <dt className="font-medium">Total / month</dt>
                <dd className="font-heading text-xl font-semibold tabular-nums">
                  {money(summary.totalMicros)}
                </dd>
              </div>
            </dl>

            {data.planPayment ? (
              <p className="text-xs text-muted-foreground">
                Plans on this account are paid{" "}
                {data.planPayment === "wallet"
                  ? "from the wallet"
                  : "by card or UPI autopay"}
                .
              </p>
            ) : (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs tracking-wide text-muted-foreground uppercase">
                Pay with
              </p>
              <ToggleGroup
                value={[payWith]}
                onValueChange={(value) => {
                  const next = value[0] as typeof payWith | undefined;
                  if (next) setPayWith(next);
                }}
                variant="outline"
                size="sm"
                disabled={busy}
              >
                <ToggleGroupItem value="wallet">Wallet</ToggleGroupItem>
                <ToggleGroupItem value="razorpay">Card or UPI autopay</ToggleGroupItem>
              </ToggleGroup>
            </div>
            )}

            <Button
              size="lg"
              disabled={busy || unchanged || empty || !payable}
              onClick={subscribe}
            >
              {busy ? <Spinner /> : null}{" "}
              {unchanged ? "This is your plan" : label}
            </Button>

            <div className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
              {empty ? (
                <p>
                  {chosen.name} needs at least one AI agent: the front desk.
                </p>
              ) : null}
              {fromWallet ? (
                <>
                  <p>
                    {money(summary.subtotalMicros)} comes out of the wallet
                    {startsLater ? ` on ${formatDay(startsLater)}` : " now"} and
                    every month after, renewing on its own.
                    {taxed ? " GST is charged when you top up, not again here." : ""}
                  </p>
                  <p className={cn(walletShort && "text-destructive")}>
                    The wallet holds {money(data.walletMicros)}.
                    {walletShort
                      ? startsLater
                        ? " Top up before then, or auto-recharge tops it up when the plan renews."
                        : " Top up on the Wallet tab first."
                      : ""}
                  </p>
                </>
              ) : !payable ? (
                <p className="text-destructive">
                  Payments aren&apos;t set up on the platform yet, so a plan
                  can&apos;t be bought here. Get in touch and we&apos;ll sort it
                  out.
                </p>
              ) : startsLater ? (
                <p>You won&apos;t be charged until {formatDay(startsLater)}.</p>
              ) : null}
              {!fromWallet &&
              data.pricing.currency === "INR" &&
              summary.totalMicros > APPROVAL_LIMIT_MICROS ? (
                <p>
                  At over {money(APPROVAL_LIMIT_MICROS)} a month, card and UPI
                  Autopay debits need your approval each time.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

type Lines = NonNullable<ReturnType<typeof quote>["perAgent"]>;

function agentRows(lines: Lines) {
  return (["ai", "human"] as const)
    .filter((kind) => lines[kind].count > 0)
    .map((kind) => {
      const line = lines[kind];
      const noun = kind === "ai" ? "AI agent" : "human agent";
      return {
        key: kind,
        label: `${line.count} ${noun}${line.count === 1 ? "" : "s"}`,
        priceMicros: line.priceMicros,
        totalMicros: line.totalMicros,
      };
    });
}

function CountStepper({
  id,
  icon,
  label,
  noun,
  value,
  line,
  currency,
  taxed,
  disabled,
  onChange,
}: {
  id: string;
  icon: IconSvgElement;
  label: string;
  noun: string;
  value: number;
  line: { priceMicros: number; listMicros: number };
  currency: string;
  taxed: boolean;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const set = (next: number) =>
    onChange(
      Math.min(
        MAX_EXTRA_AGENTS,
        Math.max(0, Number.isFinite(next) ? Math.floor(next) : 0)
      )
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Label htmlFor={id} className="flex items-center gap-2">
          <HugeiconsIcon icon={icon} strokeWidth={2} className="size-4 text-muted-foreground" />
          {label}
        </Label>
        <p className="text-sm text-muted-foreground">
          <StrikePrice
            priceMicros={line.priceMicros}
            listMicros={line.listMicros}
            currency={currency}
            className="font-medium text-foreground"
          />{" "}
          each a month{taxed ? " + GST" : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label={`One fewer ${noun}`}
          disabled={value <= 0 || disabled}
          onClick={() => set(value - 1)}
        >
          <HugeiconsIcon icon={MinusSignIcon} strokeWidth={2} />
        </Button>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_EXTRA_AGENTS}
          step={1}
          value={value}
          disabled={disabled}
          onChange={(event) => set(Number(event.target.value))}
          className="w-20 text-center tabular-nums"
        />
        <Button
          variant="outline"
          size="icon"
          aria-label={`One more ${noun}`}
          disabled={value >= MAX_EXTRA_AGENTS || disabled}
          onClick={() => set(value + 1)}
        >
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}

function SummaryRow({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3", className)}>
      <dt className="min-w-0 text-muted-foreground">{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Who the invoice is made out to
// ---------------------------------------------------------------------------

/**
 * Keyed on the saved values by its parent, so the fields start from what is
 * stored and a save elsewhere resets them.
 */
function BillingDetails({
  saved,
  canEdit,
  indian,
}: {
  saved: Profile;
  canEdit: boolean;
  /** Only an Indian business has a GSTIN to give. */
  indian: boolean;
}) {
  const workspace = useWorkspace();
  const updateBillingProfile = useMutation(
    api.subscriptions.updateBillingProfile
  );
  const [draft, setDraft] = useState<Profile>(saved);
  const [busy, setBusy] = useState(false);

  const set = (field: keyof Profile) => (value: string) =>
    setDraft((previous) => ({ ...previous, [field]: value }));
  const gstin = draft.gstin.trim();
  const gstinInvalid = gstin !== "" && !isValidGstin(gstin);

  const save = async () => {
    setBusy(true);
    try {
      await updateBillingProfile({ workspaceId: workspace._id, ...draft });
      toast.add({ title: "Billing details saved", type: "success" });
    } catch (error) {
      report("Could not save the billing details", error);
    } finally {
      setBusy(false);
    }
  };

  const field = (
    id: keyof Profile,
    label: string,
    props: React.ComponentProps<typeof Input> = {}
  ) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`billing-${id}`}>{label}</Label>
      <Input
        id={`billing-${id}`}
        value={draft[id]}
        readOnly={!canEdit}
        disabled={busy}
        onChange={(event) => set(id)(event.target.value)}
        {...props}
      />
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing details</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {field("billingName", "Legal name", { autoComplete: "organization" })}
        <div className={indian ? "flex min-w-0 flex-col gap-1.5" : "hidden"}>
          <Label htmlFor="billing-gstin">GSTIN</Label>
          <Input
            id="billing-gstin"
            value={draft.gstin}
            readOnly={!canEdit}
            disabled={busy}
            placeholder="Optional"
            aria-invalid={gstinInvalid || undefined}
            onChange={(event) => set("gstin")(event.target.value.toUpperCase())}
            className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
          />
          {gstinInvalid ? (
            <p className="text-xs text-destructive">
              A GSTIN is 15 characters, like 29ABCDE1234F1Z5.
            </p>
          ) : null}
        </div>
        {field("billingEmail", "Billing email", {
          type: "email",
          autoComplete: "email",
        })}
        {field("billingPhone", "Phone, with country code", {
          type: "tel",
          autoComplete: "tel",
          placeholder: "Phone number",
        })}
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="billing-address">Address</Label>
          <Textarea
            id="billing-address"
            rows={2}
            value={draft.billingAddress}
            readOnly={!canEdit}
            disabled={busy}
            autoComplete="street-address"
            onChange={(event) => set("billingAddress")(event.target.value)}
          />
        </div>
        {field("billingState", "State", { placeholder: "State" })}
      </CardContent>
      {canEdit ? (
        // Not held back until something changes: until the first save the
        // fields show the workspace's own contact details, which are not yet
        // the account's, and saving them as they are is a real change.
        <CardFooter className="justify-end">
          <Button disabled={busy || gstinInvalid} onClick={save}>
            {busy ? <Spinner /> : <HugeiconsIcon icon={FloppyDiskIcon} strokeWidth={2} />} Save details
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Payment history
// ---------------------------------------------------------------------------

const PURPOSE_LABEL: Record<Doc<"billingPayments">["purpose"], string> = {
  subscription: "Plan",
  wallet_topup: "Wallet top-up",
  auto_recharge: "Auto-recharge",
};

const STATUS: Record<
  Doc<"billingPayments">["status"],
  { label: string; tone: string }
> = {
  created: { label: "Not completed", tone: "bg-muted text-muted-foreground" },
  pending: {
    label: "Processing",
    tone: "bg-amber-50 text-amber-800 ring-1 ring-amber-600/20 ring-inset dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/25",
  },
  paid: {
    label: "Paid",
    tone: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/20 ring-inset dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/25",
  },
  failed: { label: "Failed", tone: "bg-destructive/10 text-destructive" },
};

function PaymentHistory({ profile }: { profile: Profile }) {
  const { money } = useMoney(useWorkspace()._id);
  const workspace = useWorkspace();
  const [downloading, setDownloading] = useState<string | null>(null);

  const download = async (row: Doc<"billingPayments">, invoiceNumber: string) => {
    setDownloading(row._id);
    try {
      const { invoicePdf } = await import("@/components/billing/invoice-pdf");
      const blob = await invoicePdf({
        theme: workspace.theme,
        billedTo: {
          name: profile.billingName,
          gstin: profile.gstin,
          email: profile.billingEmail,
          phone: profile.billingPhone,
          address: profile.billingAddress,
          state: profile.billingState,
        },
        payment: {
          invoiceNumber,
          purpose: PURPOSE_LABEL[row.purpose],
          description: row.description,
          currency: row.currency,
          subtotalMicros: row.subtotalMicros,
          gstMicros: row.gstMicros,
          totalMicros: row.totalMicros,
          paidAt: row.paidAt ?? row.createdAt,
          periodStart: row.periodStart,
          periodEnd: row.periodEnd,
          method: row.method,
          razorpayPaymentId: row.razorpayPaymentId,
        },
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Invoice ${invoiceNumber.replaceAll("/", "-")}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      report("Could not download the invoice", error);
    } finally {
      setDownloading(null);
    }
  };
  const { results, status, loadMore } = usePaginatedQuery(
    api.subscriptions.payments,
    { workspaceId: workspace._id },
    { initialNumItems: PAGE }
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payment history</CardTitle>
      </CardHeader>
      <CardContent>
        {status === "LoadingFirstPage" ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Spinner /> Loading payments…
          </div>
        ) : results.length === 0 ? (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={Invoice01Icon} strokeWidth={2} />
              </EmptyMedia>
              <EmptyTitle>No payments yet</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-28">Date</TableHead>
                    <TableHead className="min-w-40">Description</TableHead>
                    <TableHead className="hidden md:table-cell">For</TableHead>
                    <TableHead className="hidden text-right md:table-cell">
                      Amount
                    </TableHead>
                    <TableHead className="hidden text-right md:table-cell">
                      GST
                    </TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                    <TableHead className="w-10">
                      <span className="sr-only">Invoice</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.map((row) => {
                    const state = STATUS[row.status];
                    return (
                      <TableRow key={row._id}>
                        <TableCell className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatDay(row.paidAt ?? row.createdAt)}
                        </TableCell>
                        <TableCell className="max-w-64 min-w-0">
                          <span className="block truncate text-sm font-medium">
                            {row.description}
                          </span>
                          {row.periodStart && row.periodEnd ? (
                            <span className="block truncate text-xs text-muted-foreground">
                              {formatDay(row.periodStart)} –{" "}
                              {formatDay(row.periodEnd)}
                            </span>
                          ) : null}
                          <span className="block text-xs text-muted-foreground md:hidden">
                            {PURPOSE_LABEL[row.purpose]}
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-xs whitespace-nowrap text-muted-foreground md:table-cell">
                          {PURPOSE_LABEL[row.purpose]}
                          {row.method === "wallet" ? " · from wallet" : ""}
                        </TableCell>
                        <TableCell className="hidden text-right whitespace-nowrap tabular-nums md:table-cell">
                          {money(row.subtotalMicros)}
                        </TableCell>
                        <TableCell className="hidden text-right whitespace-nowrap text-muted-foreground tabular-nums md:table-cell">
                          {money(row.gstMicros)}
                        </TableCell>
                        <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">
                          {money(row.totalMicros)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge
                            variant="secondary"
                            className={state.tone}
                            title={
                              row.status === "failed" ? row.error : undefined
                            }
                          >
                            {state.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {row.status === "paid" && row.invoiceNumber ? (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label="Download invoice"
                              title="Download invoice"
                              disabled={downloading !== null}
                              onClick={() => download(row, row.invoiceNumber!)}
                            >
                              {downloading === row._id ? (
                                <Spinner />
                              ) : (
                                <HugeiconsIcon icon={Download01Icon} strokeWidth={2} />
                              )}
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {status === "CanLoadMore" || status === "LoadingMore" ? (
              <div className="flex justify-center pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={status === "LoadingMore"}
                  onClick={() => loadMore(PAGE)}
                >
                  {status === "LoadingMore" ? <Spinner /> : null} Load more
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
