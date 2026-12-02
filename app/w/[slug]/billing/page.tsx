"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BillingPanel } from "@/components/billing/billing-panel";
import { PlanTab } from "@/components/billing/plan-tab";
import { WalletTab } from "@/components/billing/wallet-tab";
import { SelectField } from "@/components/select-field";
import { useAccess } from "@/components/use-access";
import { useWorkspace } from "@/components/workspace-provider";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import type { WorkspaceArea } from "@/convex/lib/access";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ChartColumnIcon,
  Invoice01Icon,
  ViewOffSlashIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";

const TABS = ["plan", "wallet", "usage"] as const;
type Tab = (typeof TABS)[number];

const TAB_AREA: Record<Tab, WorkspaceArea> = {
  plan: "billing_plan",
  wallet: "billing_wallet",
  usage: "billing_usage",
};

const TAB_LABEL: Record<Tab, string> = {
  plan: "Plan",
  wallet: "Wallet",
  usage: "Message usage",
};

function HiddenMark({ shown }: { shown: boolean }) {
  if (!shown) return null;
  return (
    <HugeiconsIcon
      icon={ViewOffSlashIcon}
      strokeWidth={2}
      aria-label="Hidden from the customer"
      className="text-muted-foreground"
    />
  );
}

const PERIODS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

export default function BillingPage() {
  // The tab lives in the URL rather than in state: the low-balance banner
  // links straight to ?tab=wallet, and the wallet tab sends people to
  // ?tab=plan for their billing details — both have to land on the right
  // tab, including when the page is already open.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const access = useAccess();
  const workspace = useWorkspace();
  const tabs = useCachedQuery(api.subscriptions.tabs, { workspaceId: workspace._id });
  const shown = TABS.filter((name) => access.canView(TAB_AREA[name]));
  // Only the platform team sees a tab the customer does not.
  const hiddenHere = TABS.filter(
    (name) => shown.includes(name) && tabs?.hiddenFromCustomer.includes(name)
  );
  const requested = params.get("tab");
  const tab: Tab | undefined =
    shown.find((name) => name === requested) ?? shown[0];
  // The usage period rides in the URL too, so its picker can sit on the tab
  // row, level with the tabs, rather than on a line of its own.
  const period =
    PERIODS.find((row) => row.value === params.get("days"))?.value ?? "7";

  const setParam = (key: string, value: string) => {
    // Everything else in the query string is somebody else's, so it stays.
    const query = new URLSearchParams(params.toString());
    query.set(key, value);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          Billing
        </h1>
      </header>

      {!access.loading && hiddenHere.length > 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={2} className="size-4 shrink-0" />
          {hiddenHere.map((name) => TAB_LABEL[name]).join(" and ")}{" "}
          {hiddenHere.length === 1 ? "is" : "are"} hidden from this workspace&apos;s
          people. You see {hiddenHere.length === 1 ? "it" : "them"} as the platform team.
        </p>
      ) : null}

      {access.loading ? null : !tab ? (
        <p className="text-sm text-muted-foreground">
          Your role does not open billing.
        </p>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(next) => setParam("tab", String(next))}
          className="min-w-0 gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              {shown.includes("plan") ? (
                <TabsTrigger value="plan">
                  <HugeiconsIcon icon={Invoice01Icon} strokeWidth={2} /> Plan
                  <HiddenMark shown={hiddenHere.includes("plan")} />
                </TabsTrigger>
              ) : null}
              {shown.includes("wallet") ? (
                <TabsTrigger value="wallet">
                  <HugeiconsIcon icon={Wallet01Icon} strokeWidth={2} /> Wallet
                  <HiddenMark shown={hiddenHere.includes("wallet")} />
                </TabsTrigger>
              ) : null}
              {shown.includes("usage") ? (
                <TabsTrigger value="usage">
                  <HugeiconsIcon icon={ChartColumnIcon} strokeWidth={2} />{" "}
                  Message usage
                  <HiddenMark shown={hiddenHere.includes("usage")} />
                </TabsTrigger>
              ) : null}
            </TabsList>
            {tab === "usage" ? (
              <SelectField
                value={period}
                onValueChange={(next) => setParam("days", next)}
                options={PERIODS}
                aria-label="Period"
              />
            ) : null}
          </div>

          {tab === "plan" ? (
            <TabsContent value="plan">
              <PlanTab />
            </TabsContent>
          ) : null}
          {tab === "wallet" ? (
            <TabsContent value="wallet">
              <WalletTab />
            </TabsContent>
          ) : null}
          {tab === "usage" ? (
            <TabsContent value="usage">
              <BillingPanel days={Number(period)} />
            </TabsContent>
          ) : null}
        </Tabs>
      )}
    </div>
  );
}
