"use client";

import { useState } from "react";
import { Cell, Pie, PieChart } from "recharts";
import { useConvex } from "convex/react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import { RefreshIcon } from "@hugeicons/core-free-icons";
import { useWorkspace } from "@/components/workspace-provider";
import { useHourBucket } from "@/components/use-now";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

const SLICE_COLORS = [
  "var(--viz-series)",
  "var(--viz-series-alt)",
  "var(--viz-series-3)",
  "var(--viz-series-4)",
];

function duration(ms: number | null): string {
  if (ms === null) return "—";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 24) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} d`;
}

function percent(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "—";
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="font-heading text-2xl tabular-nums">{value}</CardTitle>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardHeader>
    </Card>
  );
}

function Donut({
  title,
  description,
  slices,
}: {
  title: string;
  description: string;
  slices: { key: string; label: string; value: number }[];
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const config = Object.fromEntries(
    slices.map((slice, index) => [
      slice.key,
      { label: slice.label, color: SLICE_COLORS[index % SLICE_COLORS.length] },
    ])
  ) satisfies ChartConfig;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-4 sm:flex-row">
        {total ? (
          <ChartContainer config={config} className="aspect-square h-44 shrink-0">
            <PieChart>
              <ChartTooltip content={<ChartTooltipContent nameKey="key" hideLabel />} />
              <Pie
                data={slices}
                dataKey="value"
                nameKey="key"
                innerRadius={48}
                outerRadius={80}
                strokeWidth={2}
                isAnimationActive={false}
              >
                {slices.map((slice) => (
                  <Cell key={slice.key} fill={`var(--color-${slice.key})`} />
                ))}
              </Pie>
            </PieChart>
          </ChartContainer>
        ) : (
          <div className="flex h-44 w-44 shrink-0 items-center justify-center rounded-full border border-dashed text-xs text-muted-foreground">
            Nothing yet
          </div>
        )}
        <ul className="flex w-full flex-col gap-2 text-sm">
          {slices.map((slice, index) => (
            <li key={slice.key} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-sm"
                style={{ background: SLICE_COLORS[index % SLICE_COLORS.length] }}
              />
              <span className="flex-1 text-muted-foreground">{slice.label}</span>
              <span className="font-medium tabular-nums">{slice.value.toLocaleString()}</span>
              <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                {percent(slice.value, total)}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function TeamPerformance() {
  const workspace = useWorkspace();
  const now = useHourBucket();
  const [range, setRange] = useState("7");
  const convex = useConvex();
  const args = { workspaceId: workspace._id, days: Number(range), now };
  const { data: stats, refetch, isFetching } = useQuery({
    queryKey: ["teamPerformance", args],
    queryFn: () => convex.query(api.teamPerformance.performance, args),
    staleTime: 5 * 60_000,
    throwOnError: true,
  });

  return (
    <div className="flex flex-col gap-5 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          How the conversations were solved, and how each human agent handled
          the ones handed to them.
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} className={cn(isFetching && "animate-spin")} />
          </Button>
          <SelectField
            id="performance-range"
            aria-label="Period"
            value={range}
            onValueChange={setRange}
            options={RANGES}
          />
        </div>
      </div>

      {stats === undefined ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Loading performance…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Conversations started" value={stats.totals.conversations.toLocaleString()} />
            <Stat
              label="Solved by AI agents"
              value={stats.totals.solvedByAi.toLocaleString()}
              hint={`${percent(stats.totals.solvedByAi, stats.totals.conversations)} of the total`}
            />
            <Stat
              label="Solved by the human team"
              value={stats.totals.solvedByTeam.toLocaleString()}
              hint={`${percent(stats.totals.solvedByTeam, stats.totals.conversations)} of the total`}
            />
            <Stat
              label="Escalated in this period"
              value={stats.escalations.total.toLocaleString()}
              hint={`${stats.unassignedNow.toLocaleString()} unassigned right now`}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Human agents</CardTitle>
              <CardDescription>
                Conversations assigned to each person in this period.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {stats.humans.length === 0 ? (
                <p className="text-sm text-muted-foreground">No human agents yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Agent</TableHead>
                      <TableHead className="text-right">Assigned</TableHead>
                      <TableHead className="text-right">Open now</TableHead>
                      <TableHead className="text-right">Resolved</TableHead>
                      <TableHead className="text-right">Avg first response</TableHead>
                      <TableHead className="text-right">Close rate</TableHead>
                      <TableHead className="text-right">Satisfaction</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stats.humans.map((row) => (
                      <TableRow key={row.memberId}>
                        <TableCell className="font-medium">
                          <span className="flex items-center gap-2">
                            <span
                              aria-hidden
                              className={cn(
                                "size-1.5 rounded-full",
                                row.status === "active"
                                  ? "bg-emerald-500"
                                  : row.status === "away"
                                    ? "bg-amber-500"
                                    : "bg-muted-foreground/40"
                              )}
                            />
                            {row.name}
                            {row.isOwner ? (
                              <span className="text-xs font-normal text-muted-foreground">Admin</span>
                            ) : null}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{row.assigned}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.open}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.resolved}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {duration(row.avgFirstResponseMs)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.closeRate === null ? "—" : `${row.closeRate}%`}
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant="outline">Coming soon</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Donut
              title="Who solved it"
              description="Conversations started in this period."
              slices={[
                { key: "ai", label: "AI agents", value: stats.totals.solvedByAi },
                { key: "team", label: "Human team", value: stats.totals.solvedByTeam },
                { key: "waiting", label: "Waiting on the team", value: stats.totals.waiting },
              ]}
            />
            <Donut
              title="Escalations"
              description="Conversations escalated in this period, and where they are now."
              slices={[
                { key: "unassigned", label: "Unassigned", value: stats.escalations.unassigned },
                { key: "assigned", label: "Assigned", value: stats.escalations.assigned },
                { key: "resolved", label: "Resolved", value: stats.escalations.resolved },
                { key: "returned", label: "Back with the AI", value: stats.escalations.returnedToAi },
              ]}
            />
          </div>

          {stats.aiAgents.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Solved by each AI agent</CardTitle>
                <CardDescription>
                  Conversations the AI finished with no human reply.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {stats.aiAgents.map((agent) => (
                  <div key={agent.agentId} className="flex items-center gap-3 text-sm">
                    <span className="w-40 truncate">{agent.name}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-[var(--viz-series)]"
                        style={{
                          width: `${(agent.solved / stats.aiAgents[0].solved) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="w-12 text-right font-medium tabular-nums">
                      {agent.solved.toLocaleString()}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
