"use client";

import { useId, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ChartLineData01Icon,
  LayoutTable01Icon,
} from "@hugeicons/core-free-icons";

// ---------------------------------------------------------------------------
// Palette.
//
// The design system ships one viz ramp (--chart-1…5): five steps of a single
// near-neutral stone hue — a sequential ramp, not a categorical palette. So
// every chart here encodes magnitude with one hue and lets length or position
// carry the comparison; nothing needs a second series colour.
//
// The ramp is identical in light and dark, so the step is SELECTED per mode
// rather than used as shipped: its light end measures 1.49:1 on white, below
// the 2:1 ordinal floor. Light takes the dark end (#57534d, 7.64:1 on white),
// dark takes the light end (#79716b, 3.65:1 on the #1c1917 card). Validated
// with the dataviz palette validator in --ordinal mode; both modes pass.
//
// The per-mode step lives in globals.css as --viz-series/--viz-series-alt, under
// :root and .dark. Referencing the token (not a hex pair, and not CSS
// light-dark(), which follows color-scheme — a declaration this app never makes)
// keeps the charts on the same class-based dark mode as the rest of the UI.
// ---------------------------------------------------------------------------

const SERIES = "var(--viz-series)"; // light --chart-3 / dark --chart-1
const SERIES_ALT = "var(--viz-series-alt)"; // light --chart-4 / dark --chart-2
const SERIES_THIRD = "var(--viz-series-3)";
const SERIES_FOURTH = "var(--viz-series-4)";
const SERIES_FIFTH = "var(--viz-series-5)";

function formatDay(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function NoData({ label }: { label: string }) {
  return (
    <Empty className="min-h-40 border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={ChartLineData01Icon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>Nothing to plot yet</EmptyTitle>
        <EmptyDescription>{label}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

// ---------------------------------------------------------------------------
// Sparkline for a stat tile. No axes, no grid — it is a shape, not a plot,
// so the tile's value carries the number and this carries the direction.
// ---------------------------------------------------------------------------

export function Sparkline({
  data,
  dataKey,
  label,
}: {
  data: Array<Record<string, unknown>>;
  dataKey: string;
  label: string;
}) {
  const config = {
    [dataKey]: { label, color: SERIES },
  } satisfies ChartConfig;

  // One data point cannot draw a line — render the point itself so the tile
  // does not look broken on a workspace with a single day of activity.
  const plotted = data.filter(
    (row) => row[dataKey] !== null && row[dataKey] !== undefined
  ).length;

  return (
    <ChartContainer
      config={config}
      className="h-10 w-full"
      aria-label={`${label} trend`}
    >
      <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`spark-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
            {/* Area fill is a ~10% wash of the series hue, never a block. */}
            <stop
              offset="0%"
              stopColor={`var(--color-${dataKey})`}
              stopOpacity={0.18}
            />
            <stop
              offset="100%"
              stopColor={`var(--color-${dataKey})`}
              stopOpacity={0.02}
            />
          </linearGradient>
        </defs>
        <Area
          dataKey={dataKey}
          type="monotone"
          stroke={`var(--color-${dataKey})`}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill={`url(#spark-${dataKey})`}
          dot={
            plotted === 1
              ? { r: 3, strokeWidth: 0, fill: `var(--color-${dataKey})` }
              : false
          }
          // Quiet days are gaps, not zeros — a missing reply time is unknown.
          connectNulls
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

// ---------------------------------------------------------------------------
// Activity over time. One series, so no legend — the card title names it.
// Ships a table view so no value is reachable only by hovering.
// ---------------------------------------------------------------------------

type Column = {
  key: string;
  label: string;
  format?: (value: number) => string;
  /**
   * Counts must not tick at 1.5; money must not tick at 0, 1, 2 while the
   * data sits around 0.003. Defaults to whole numbers, which is what a
   * message count wants.
   */
  fractional?: boolean;
};

type ActivityDay = Record<string, unknown> & { date: string };

const activityColumns: Column[] = [
  { key: "messages", label: "Messages" },
  { key: "conversations", label: "Conversations" },
];

function activityValue(row: ActivityDay, key: string) {
  const value = row[key];
  return typeof value === "number" ? value : 0;
}

function ActivityValues({
  data,
  columns = activityColumns,
  className,
}: {
  data: ActivityDay[];
  columns?: Column[];
  className: string;
}) {
  return (
    <div className={cn("overflow-y-auto rounded-md border border-border", className)}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Day</TableHead>
            {columns.map((column) => (
              <TableHead key={column.key} scope="col" className="text-right">
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...data].reverse().map((row) => (
            <TableRow key={row.date}>
              <TableCell>{formatDay(row.date)}</TableCell>
              {columns.map((column) => {
                const value = activityValue(row, column.key);
                return (
                  <TableCell key={column.key} className="text-right tabular-nums">
                    {column.format ? column.format(value) : value.toLocaleString()}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const messagesConfig = {
  messages: { label: "Messages", color: "var(--primary)" },
} satisfies ChartConfig;

export function DashboardMessagesChart({
  data,
  windowDays,
}: {
  data: (ActivityDay & { messages: number; conversations: number })[];
  windowDays: number;
}) {
  const gradientId = useId();
  const total = data.reduce((sum, day) => sum + day.messages, 0);

  return (
    <Tabs defaultValue="chart" className="min-w-0 lg:col-span-2">
      <Card className="h-full">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <HugeiconsIcon icon={ChartLineData01Icon} aria-hidden="true" className="size-4" strokeWidth={2} />
            </span>
            <div>
              <CardTitle>Messages per day</CardTitle>
              <CardDescription>{total.toLocaleString()} messages over {windowDays} days</CardDescription>
            </div>
          </div>
          <TabsList aria-label="Messages per day view">
            <TabsTrigger value="chart" className="px-2.5 text-xs transition-none">Chart</TabsTrigger>
            <TabsTrigger value="values" className="px-2.5 text-xs transition-none">Values</TabsTrigger>
          </TabsList>
        </CardHeader>
        <CardContent className="flex flex-1 items-center">
          <TabsContent value="chart" className="min-w-0 outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            {total > 0 ? (
              <ChartContainer config={messagesConfig} className="h-64 w-full">
                <AreaChart
                  accessibilityLayer
                  data={data}
                  title="Messages per day"
                  margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                >
                  <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--color-messages)" stopOpacity={0.24} />
                      <stop offset="100%" stopColor="var(--color-messages)" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatDay}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={24}
                  />
                  <YAxis allowDecimals={false} width="auto" tickLine={false} axisLine={false} tickMargin={8} />
                  <ChartTooltip
                    isAnimationActive={false}
                    content={
                      <ChartTooltipContent
                        labelFormatter={(label) => typeof label === "string" ? formatDay(label) : label}
                      />
                    }
                  />
                  <Area
                    type="step"
                    dataKey="messages"
                    stroke="var(--color-messages)"
                    strokeWidth={2}
                    fill={`url(#${gradientId})`}
                    fillOpacity={1}
                    dot={data.length === 1}
                    activeDot={{ r: 4, stroke: "var(--card)", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ChartContainer>
            ) : (
              <div className="flex h-64 items-center justify-center">
                <NoData label="There were no messages in the selected period." />
              </div>
            )}
          </TabsContent>
          <TabsContent value="values" className="min-w-0 outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            <ActivityValues data={data} className="h-64" />
          </TabsContent>
        </CardContent>
      </Card>
    </Tabs>
  );
}

export function ActivityChart({
  data,
  windowDays,
  truncated,
  series = { key: "messages", label: "Messages" },
  columns,
  noun = "messages",
  emptyLabel = "Messages appear here once an agent starts replying.",
}: {
  data: ActivityDay[];
  windowDays: number;
  truncated?: boolean;
  series?: Column;
  columns?: Column[];
  noun?: string;
  emptyLabel?: string;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");

  const config = {
    [series.key]: { label: series.label, color: SERIES },
  } satisfies ChartConfig;

  const total = data.reduce((sum, row) => sum + activityValue(row, series.key), 0);
  if (total === 0) {
    return <NoData label={emptyLabel} />;
  }

  // Grid, axes and tooltip are the same whichever mark is drawn, so they are
  // built once. An array of children is a shape recharts reads exactly as it
  // reads literal siblings.
  const frame = [
    // Solid hairline grid, horizontal only, recessive.
    <CartesianGrid
      key="grid"
      vertical={false}
      stroke="var(--border)"
      strokeWidth={1}
    />,
    <XAxis
      key="date"
      dataKey="date"
      tickFormatter={formatDay}
      tickLine={false}
      axisLine={false}
      minTickGap={24}
      tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
    />,
    <YAxis
      key="value"
      allowDecimals={series.fractional ?? false}
      // A formatted money tick needs room that a 2-digit count does not.
      width={series.fractional ? 56 : 28}
      tickFormatter={
        series.fractional && series.format
          ? (value) => series.format!(Number(value))
          : undefined
      }
      tickLine={false}
      axisLine={false}
      tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
    />,
    <ChartTooltip
      key="tooltip"
      content={
        <ChartTooltipContent
          labelFormatter={(l) => formatDay(String(l))}
          // The default row prints value.toLocaleString(), which renders a
          // cost of 0.0031 as "0.003" — unitless, and rounded past the point
          // where these figures actually live. A series that formats its own
          // axis has to format the tooltip too, and doing that means owning
          // the whole row, indicator included.
          formatter={
            series.format
              ? (value) => (
                  <>
                    <div
                      className="size-2.5 shrink-0 rounded-[2px]"
                      style={{ background: `var(--color-${series.key})` }}
                    />
                    <div className="flex flex-1 items-center justify-between leading-none">
                      <span className="text-muted-foreground">
                        {series.label}
                      </span>
                      <span className="font-mono font-medium text-foreground tabular-nums">
                        {series.format!(Number(value))}
                      </span>
                    </div>
                  </>
                )
              : undefined
          }
        />
      }
    />,
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {series.format ? series.format(total) : total.toLocaleString()}{" "}
          {noun} over {windowDays} days
          {truncated ? " · earliest days may be partial" : ""}
        </p>
        <div className="flex gap-1">
          <Button
            size="lg"
            variant={view === "chart" ? "secondary" : "ghost"}
            onClick={() => setView("chart")}
          >
            <HugeiconsIcon icon={ChartLineData01Icon} strokeWidth={2} /> Chart
          </Button>
          <Button
            size="lg"
            variant={view === "table" ? "secondary" : "ghost"}
            onClick={() => setView("table")}
          >
            <HugeiconsIcon icon={LayoutTable01Icon} strokeWidth={2} /> Values
          </Button>
        </div>
      </div>

      {view === "chart" ? (
        // Height includes the x-axis band so the axis labels are never cropped.
        <ChartContainer config={config} className="h-56 w-full">
          <BarChart
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
          >
            {frame}
            <Bar
              dataKey={series.key}
              fill={`var(--color-${series.key})`}
              // Rounded data-end only, as RankedBars does: the baseline is
              // shared with the axis and has to stay square.
              radius={[4, 4, 0, 0]}
              // Uncapped, a 7-day window renders seven slabs a sixth of the
              // card wide. A 90-day one thins out on its own.
              maxBarSize={32}
              // Both call sites are live Convex subscriptions, so every new
              // message and every model call re-renders this. Bars re-growing
              // from the baseline each time is motion carrying no information.
              isAnimationActive={false}
            />
          </BarChart>
        </ChartContainer>
      ) : (
        <ActivityValues data={data} columns={columns} className="max-h-56" />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ranked magnitude.
//
// Rendered as DOM rather than SVG on purpose: recharts drops the value label on
// a zero-width bar, so five empty statuses came out as bare names with no
// number — indistinguishable from missing data. Real text also means every
// value is readable without hovering, which is the table-view requirement met
// by construction.
//
// One colour for every bar: length already encodes the value, so a per-bar ramp
// would double-encode it and burn the only free channel.
// ---------------------------------------------------------------------------

export function RankedBars({
  data,
  categoryKey,
  valueKey,
  valueLabel,
  emptyLabel,
  formatCategory,
  formatValue,
}: {
  data: Array<Record<string, string | number>>;
  categoryKey: string;
  valueKey: string;
  valueLabel: string;
  emptyLabel: string;
  formatCategory?: (value: string) => string;
  /** Raw counts read fine; money does not. */
  formatValue?: (value: number) => string;
}) {
  const rows = data.map((row) => ({
    category: String(row[categoryKey]),
    value: Number(row[valueKey] ?? 0),
  }));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  if (rows.length === 0 || total === 0) return <NoData label={emptyLabel} />;

  const max = Math.max(...rows.map((row) => row.value));

  return (
    <table className="w-full border-separate border-spacing-y-1.5 text-sm">
      <caption className="sr-only">
        {valueLabel} by {categoryKey}
      </caption>
      <tbody>
        {rows.map((row) => (
          <tr key={row.category}>
            <th
              scope="row"
              className="w-[44%] pr-3 text-right align-middle leading-tight font-normal text-muted-foreground"
            >
              {formatCategory ? formatCategory(row.category) : row.category}
            </th>
            <td className="align-middle">
              {/* Track is the surface; the bar grows from a single baseline
                  with a 4px rounded data-end. */}
              <div className="h-3.5 w-full">
                <div
                  className="h-full rounded-r-[4px]"
                  style={{
                    width: max > 0 ? `${(row.value / max) * 100}%` : "0%",
                    minWidth: row.value > 0 ? "2px" : "0",
                    background: SERIES,
                  }}
                />
              </div>
            </td>
            <td className="whitespace-nowrap pl-2 text-right align-middle tabular-nums">
              {/* Value in text ink, never the data colour. */}
              <span className={row.value === 0 ? "text-muted-foreground" : ""}>
                {formatValue ? formatValue(row.value) : row.value}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------
// Part-to-whole across two channels. A single stacked bar, two steps of the
// same hue, separated by a 2px surface gap — not a two-slice pie.
// ---------------------------------------------------------------------------

export function ChannelSplit({
  whatsapp,
  instagram,
  messenger = 0,
  rcs = 0,
  telegram = 0,
  web,
}: {
  whatsapp: number;
  instagram: number;
  messenger?: number;
  rcs?: number;
  telegram?: number;
  web: number;
}) {
  const total = whatsapp + instagram + messenger + rcs + telegram + web;
  if (total === 0) {
    return (
      <NoData label="Conversations are grouped by where they arrived from." />
    );
  }

  const rows = [
    { key: "whatsapp", label: "WhatsApp", value: whatsapp, tone: SERIES },
    { key: "instagram", label: "Instagram", value: instagram, tone: SERIES_ALT },
    { key: "messenger", label: "Messenger", value: messenger, tone: SERIES_FOURTH },
    { key: "rcs", label: "RCS", value: rcs, tone: SERIES_FOURTH },
    { key: "telegram", label: "Telegram", value: telegram, tone: SERIES_FIFTH },
    { key: "web", label: "Web chat", value: web, tone: SERIES_THIRD },
  ].filter((row) => row.value > 0 || ["whatsapp", "instagram", "web"].includes(row.key));

  return (
    <div className="flex flex-col gap-3">
      {/* The bar itself. flex + gap gives the 2px surface gap for free. */}
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full"
        role="img"
        aria-label={`${rows.map((row) => `${row.label} ${row.value}`).join(", ")}, of ${total} conversations`}
      >
        {rows
          .filter((row) => row.value > 0)
          .map((row) => (
            <div
              key={row.key}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{
                width: `${(row.value / total) * 100}%`,
                background: row.tone,
              }}
            />
          ))}
      </div>

      {/* Legend doubles as the value table — identity is never colour-alone. */}
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-2 text-sm">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{
                background: row.tone,
              }}
            />
            <span className="text-muted-foreground">{row.label}</span>
            <span className="ml-auto tabular-nums">{row.value}</span>
            <Badge variant="ghost" className="tabular-nums">
              {Math.round((row.value / total) * 100)}%
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stat tile: label · value · delta · sparkline.
// ---------------------------------------------------------------------------

export function StatTile({
  label,
  value,
  previous,
  data,
  dataKey,
  suffix,
  format,
  lowerIsBetter = false,
}: {
  label: string;
  value: number | null;
  previous: number | null;
  /** Omit both to render a tile with no sparkline. */
  data?: Array<Record<string, unknown>>;
  dataKey?: string;
  suffix?: string;
  /** Overrides toLocaleString — money needs more decimals than a count. */
  format?: (value: number) => string;
  lowerIsBetter?: boolean;
}) {
  const hasDelta =
    value !== null && previous !== null && previous !== 0 && value !== previous;
  const change = hasDelta
    ? Math.round(((value - previous) / previous) * 100)
    : 0;
  const improved = lowerIsBetter ? change < 0 : change > 0;

  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <div className="flex items-end gap-2">
        {/* Proportional figures: tabular-nums makes big numbers look loose. */}
        <span className="font-heading text-2xl font-semibold leading-none">
          {value === null ? "—" : format ? format(value) : value.toLocaleString()}
          {value !== null && suffix ? (
            <span className="ml-0.5 text-base font-normal text-muted-foreground">
              {suffix}
            </span>
          ) : null}
        </span>
        {hasDelta ? (
          <span
            className={cn(
              "text-xs leading-none",
              improved ? "text-primary" : "text-muted-foreground"
            )}
          >
            {change > 0 ? "+" : ""}
            {change}%
          </span>
        ) : null}
      </div>
      {data && dataKey ? (
        <Sparkline data={data} dataKey={dataKey} label={label} />
      ) : null}
    </div>
  );
}
