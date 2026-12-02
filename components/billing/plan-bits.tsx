import { useMemo } from "react";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatMoney } from "@/convex/lib/billing";
import {
  PLATFORM_CURRENCY,
  PLATFORM_LOCALE,
  SUBSCRIPTION_STATUS,
  type Access,
  type PerAgentPrice,
} from "@/convex/lib/plans";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  ArrowRight01Icon,
  RoboticIcon,
  Tick02Icon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";

/**
 * Small pieces the Plan, Wallet and admin pages share, so a rupee, a date
 * and a plan's standing read the same on all of them.
 */

const localeFor = (currency: string) =>
  currency === PLATFORM_CURRENCY ? PLATFORM_LOCALE : "en-US";

/**
 * Money in the billing currency: ₹1,23,456 the Indian way, and ₹5,898.82
 * when there are paise. A price is usually whole, and "₹4,999.00" on a plan
 * card is noise; below one unit — one message — the four decimals
 * formatMoney keeps are the point.
 */
export function moneyIn(currency: string): (micros: number) => string {
  const locale = localeFor(currency);
  const whole = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  });
  return (micros) =>
    micros % 1_000_000 === 0
      ? whole.format(micros / 1_000_000)
      : formatMoney(micros, currency, locale);
}

export function currencySymbol(currency: string): string {
  return (
    new Intl.NumberFormat(localeFor(currency), { style: "currency", currency })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value ?? currency
  );
}

/**
 * Money in a workspace's billing currency, or — without one — the default a
 * new account starts on.
 */
export function useMoney(workspaceId?: Id<"workspaces">) {
  const currency =
    useCachedQuery(api.plans.currency, workspaceId ? { workspaceId } : {}) ??
    PLATFORM_CURRENCY;
  return useMemo(
    () => ({
      currency,
      money: moneyIn(currency),
      symbol: currencySymbol(currency),
    }),
    [currency]
  );
}

/** Whole rupees for a box the person types into — "999", not "₹999.00". */
export function rupeesOf(micros: number): string {
  return String(Math.round(micros / 10_000) / 100);
}

const DAY = new Intl.DateTimeFormat(PLATFORM_LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatDay(timestamp: number | null | undefined): string {
  return typeof timestamp === "number" ? DAY.format(timestamp) : "—";
}

/** "in 3 days", "today", "2 days ago" — for a date that matters soon. */
export function daysFrom(timestamp: number, now: number): string {
  const days = Math.round((timestamp - now) / (24 * 60 * 60 * 1000));
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

const ACCESS_LABEL: Record<Access["state"], string> = {
  open: "No plan needed",
  trial: "Free trial",
  active: "Active",
  grace: "Payment due",
  locked: "Locked",
};

const ACCESS_TONE: Record<Access["state"], string> = {
  open: "bg-muted text-muted-foreground",
  trial:
    "bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 ring-inset dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-400/25",
  active:
    "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/20 ring-inset dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/25",
  grace:
    "bg-amber-50 text-amber-800 ring-1 ring-amber-600/20 ring-inset dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/25",
  locked: "bg-destructive/10 text-destructive",
};

export function AccessBadge({
  access,
  className,
}: {
  access: Access;
  className?: string;
}) {
  return (
    <Badge
      variant="secondary"
      className={cn(ACCESS_TONE[access.state], className)}
    >
      {ACCESS_LABEL[access.state]}
    </Badge>
  );
}

export function subscriptionLabel(status: string): string {
  return SUBSCRIPTION_STATUS[status] ?? status;
}

/** A price with its list price struck through beside it, when there is one. */
export function StrikePrice({
  priceMicros,
  listMicros,
  currency,
  className,
  listClassName,
}: {
  priceMicros: number;
  listMicros: number;
  /** The plan's own currency; without one, the default. */
  currency?: string;
  className?: string;
  listClassName?: string;
}) {
  const fallback = useMoney();
  const money = currency ? moneyIn(currency) : fallback.money;
  return (
    <span className={cn("inline-flex items-baseline gap-1.5", className)}>
      {listMicros > priceMicros ? (
        <ListPrice micros={listMicros} money={money} className={cn("text-[0.8em]", listClassName)} />
      ) : null}
      <span>{money(priceMicros)}</span>
    </span>
  );
}

/** A list price with a line drawn through it, left to right, once it appears. */
export function ListPrice({
  micros,
  money,
  animate = false,
  className,
}: {
  micros: number;
  money: (micros: number) => string;
  animate?: boolean;
  className?: string;
}) {
  if (!animate) {
    return (
      <span className={cn("font-normal text-muted-foreground line-through", className)}>
        {money(micros)}
      </span>
    );
  }
  return (
    <span className={cn("relative inline-block font-normal text-muted-foreground", className)}>
      {money(micros)}
      <span
        aria-hidden
        className="absolute inset-x-[-2px] top-1/2 h-[1.5px] origin-left -translate-y-1/2 rounded-full bg-current animate-strike motion-reduce:animate-none"
      />
      <span className="sr-only"> (was)</span>
    </span>
  );
}

/** What a discount takes off, as a percentage, or null when there is none. */
export function SaveBadge({
  priceMicros,
  listMicros,
  animate = false,
  className,
}: {
  priceMicros: number;
  listMicros: number;
  animate?: boolean;
  className?: string;
}) {
  if (listMicros <= priceMicros || listMicros <= 0) return null;
  const percent = Math.round(((listMicros - priceMicros) / listMicros) * 100);
  if (percent < 1) return null;
  return (
    <Badge
      variant="secondary"
      className={cn(
        "bg-emerald-500/10 font-semibold text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
        animate && "animate-save-in motion-reduce:animate-none",
        className
      )}
    >
      Save {percent}%
    </Badge>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The desks every plan comes with. They are among its AI agents, but take none
 * of the custom agent seats the plan's own figure counts.
 */
const DESKS = [
  { name: "Front desk", detail: "answers first and routes every chat" },
  { name: "Follow-up desk", detail: "files leads and nudges quiet ones" },
  { name: "Marketing agent", detail: "festival and birthday greetings" },
];

/**
 * The agents a plan comes with as one figure — the desks, its custom agents
 * and its people — opening onto what makes it up and what one more costs.
 */
export function IncludedAgents({
  plan,
  seat,
  selected = false,
  className,
}: {
  plan: {
    name: string;
    includedAiAgents: number;
    includedHumanAgents: number;
    perAgent?: PerAgentPrice | null;
  };
  /** One extra agent, when the page knows what it sells at. */
  seat?: {
    priceMicros: number;
    listMicros: number;
    currency?: string;
    /** False when the currency carries no GST. */
    taxed?: boolean;
  };
  selected?: boolean;
  className?: string;
}) {
  const custom = plan.includedAiAgents;
  const ai = DESKS.length + custom;
  const human = plan.includedHumanAgents;
  const per = plan.perAgent ?? null;
  const taxed = seat?.taxed === false ? "" : " + GST";

  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-lg border bg-background px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-muted/50",
          className
        )}
      >
        <HugeiconsIcon icon={UserGroupIcon} strokeWidth={2}
          className={cn(
            "size-6 shrink-0",
            selected ? "text-primary" : "text-muted-foreground"
          )} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold">
            {per ? "Pay per agent" : `${count(ai + human, "agent")} included`}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {per
              ? `Desks first, then custom agents · ${count(human, "human agent")} free`
              : `${count(ai, "AI agent")} + ${count(human, "human agent")}`}
          </span>
        </span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>

      <PopoverContent side="bottom" align="end" className="w-80 gap-3 p-3">
        <PopoverHeader>
          <PopoverTitle>What {plan.name} includes</PopoverTitle>
        </PopoverHeader>

        <IncludedGroup icon={RoboticIcon} title={count(ai, "AI agent")}>
          {DESKS.map((desk) => (
            <IncludedLine
              key={desk.name}
              name={desk.name}
              detail={desk.detail}
            />
          ))}
          {custom > 0 ? (
            <IncludedLine
              name={count(custom, "custom agent")}
              detail="built around your business"
            />
          ) : null}
        </IncludedGroup>

        <IncludedGroup
          icon={UserIcon}
          title={count(human, "human agent")}
          className="border-t pt-3"
        />

        {per ? (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            The AI agents you pay for go to the front desk, then the follow-up
            desk, then the marketing desk, then custom agents. Each AI agent{" "}
            <StrikePrice
              priceMicros={per.aiMicros}
              listMicros={per.aiListMicros}
              currency={seat?.currency}
              className="font-medium text-foreground"
            />
            , each more human agent{" "}
            <StrikePrice
              priceMicros={per.humanMicros}
              listMicros={per.humanListMicros}
              currency={seat?.currency}
              className="font-medium text-foreground"
            />{" "}
            a month{taxed}
          </p>
        ) : seat ? (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            Extra agents{" "}
            <StrikePrice
              priceMicros={seat.priceMicros}
              listMicros={seat.listMicros}
              currency={seat.currency}
              className="font-medium text-foreground"
            />{" "}
            each a month{seat.taxed === false ? "" : " + GST"}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function IncludedGroup({
  icon: Icon,
  title,
  detail,
  children,
  className,
}: {
  icon: IconSvgElement;
  title: string;
  detail?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start gap-2.5", className)}>
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
        <HugeiconsIcon icon={Icon} strokeWidth={2} className="size-4 text-muted-foreground" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-col">
          <span className="text-sm leading-7 font-medium">{title}</span>
          {detail ? (
            <span className="text-xs text-muted-foreground">{detail}</span>
          ) : null}
        </div>
        {children ? <ul className="flex flex-col gap-1">{children}</ul> : null}
      </div>
    </div>
  );
}

function IncludedLine({ name, detail }: { name: string; detail: string }) {
  return (
    <li className="flex items-start gap-2 text-xs">
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="mt-px size-3.5 shrink-0 text-primary" />
      <span>
        <span className="font-medium">{name}</span>
        <span className="text-muted-foreground"> · {detail}</span>
      </span>
    </li>
  );
}

/** A plan's feature lines, each ticked. */
export function PlanFeatures({
  features,
  className,
}: {
  features: string[];
  className?: string;
}) {
  if (features.length === 0) return null;
  return (
    <ul className={cn("flex flex-col gap-2 text-sm", className)}>
      {features.map((feature, index) => (
        <li key={index} className="flex items-start gap-2.5">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>{feature}</span>
        </li>
      ))}
    </ul>
  );
}
