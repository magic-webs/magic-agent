"use client";

import {
  ArrowDownRight01Icon,
  ArrowUpRight01Icon,
  ConversationIcon,
  Message01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Bar, BarChart, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { cn } from "@/lib/utils";

const metrics = [
  { key: "messages", icon: Message01Icon },
  { key: "conversations", icon: ConversationIcon },
] as const;

const chartConfig = {
  messages: { label: "Messages", color: "var(--primary)" },
  conversations: { label: "Conversations", color: "var(--viz-series)" },
} satisfies ChartConfig;

type Metric = (typeof metrics)[number]["key"];
type Counts = Record<Metric, number>;
type DailyCounts = Counts & { date: string };

const dayFormatter = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function formatDay(day: string) {
  return dayFormatter.format(new Date(`${day}T00:00:00Z`));
}

export function DashboardActivityTotals({
  daily,
  totals,
  previous,
}: {
  daily: DailyCounts[];
  totals: Counts;
  previous: Counts;
}) {
  const firstDay = daily[0];
  const lastDay = daily[daily.length - 1];

  return (
    <section aria-label="Activity totals" className="grid gap-3 sm:grid-cols-2">
      {metrics.map(({ key, icon }) => {
        const { label, color } = chartConfig[key];
        const value = totals[key];
        const prior = previous[key];
        const delta = prior > 0 ? Math.round(((value - prior) / prior) * 100) : null;
        const trendIcon = delta === null || delta === 0
          ? null
          : delta > 0 ? ArrowUpRight01Icon : ArrowDownRight01Icon;

        return (
          <Card key={key} className="@container min-w-0 gap-3">
            <CardHeader className="flex items-center gap-2.5">
              <span className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg",
                key === "messages" ? "bg-primary/10 text-primary" : "bg-muted text-foreground",
              )}>
                <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" strokeWidth={2} />
              </span>
              <CardTitle className="text-sm">{label}</CardTitle>
            </CardHeader>
            <CardContent className="grid items-end gap-3 @xs:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <p className="font-heading text-3xl leading-none font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]">
                  {value.toLocaleString()}
                </p>
                <div className="mt-2 flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                  {delta !== null && (
                    <Badge variant="secondary" className={cn("tabular-nums", delta > 0 && "bg-primary/10 text-primary")}>
                      {trendIcon && <HugeiconsIcon icon={trendIcon} aria-hidden="true" strokeWidth={2} />}
                      {delta > 0 ? "+" : ""}{delta}%
                    </Badge>
                  )}
                  <span>{delta === null ? "No activity in previous period" : "vs. previous period"}</span>
                </div>
              </div>
              {firstDay && lastDay && (
                <div className="w-full min-w-0 max-w-72 justify-self-end">
                  <ChartContainer config={chartConfig} className="h-12 w-full">
                    <BarChart
                      accessibilityLayer
                      data={daily}
                      title={`${label} per day`}
                      margin={{ top: 2, right: 0, bottom: 0, left: 0 }}
                    >
                      <XAxis dataKey="date" hide />
                      <YAxis domain={[0, (max: number) => Math.max(1, max)]} hide />
                      <ChartTooltip
                        cursor={false}
                        isAnimationActive={false}
                        position={{ y: -30 }}
                        content={
                          <ChartTooltipContent
                            className="min-w-24"
                            labelFormatter={(label) => typeof label === "string" ? formatDay(label) : label}
                            hideIndicator
                          />
                        }
                      />
                      <Bar
                        dataKey={key}
                        fill={color}
                        background={{ fill: "var(--muted)", radius: 2 }}
                        radius={[2, 2, 0, 0]}
                        maxBarSize={10}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ChartContainer>
                  <div aria-hidden="true" className="mt-1 flex justify-between gap-1 text-[11px] text-muted-foreground">
                    <span>{formatDay(firstDay.date)}</span>
                    {lastDay !== firstDay && <span>{formatDay(lastDay.date)}</span>}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
