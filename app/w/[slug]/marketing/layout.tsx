"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";

import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useWorkspace } from "@/components/workspace-provider";
import { AgentAvatar } from "@/components/agent-avatar";
import { fail } from "@/components/marketing/format";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/select-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlertCircleIcon, SparklesIcon, WhatsappIcon } from "@hugeicons/core-free-icons";
import { useMarketingAction, useMarketingMutation, useMarketingQuery } from "@/lib/marketing-backend";

export default function MarketingLayout({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const overview = useMarketingQuery(api.marketing.overview, { workspaceId: workspace._id });
  const ensureDesk = useMarketingMutation(api.marketing.ensureDesk);
  const setChannel = useMarketingMutation(api.marketing.setChannel);
  const syncTemplates = useMarketingAction(api.marketingTemplates.sync);
  const deskBlocks = useMarketingQuery(api.subscriptions.deskBlocks, {
    workspaceId: workspace._id,
  });
  const [creatingDesk, setCreatingDesk] = useState(false);
  const [savingChannel, setSavingChannel] = useState(false);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6">
      {overview === undefined ? (
        <div className="flex items-center gap-3 rounded-lg border border-border p-3" aria-hidden>
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
          <Skeleton className="h-7 w-28 shrink-0 rounded-lg" />
        </div>
      ) : overview ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
          <AgentAvatar name={overview.desk?.botName ?? workspace.name} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Marketing desk</p>
            <p className="text-xs text-muted-foreground">
              {overview.channel ? (
                <>
                  <HugeiconsIcon icon={WhatsappIcon} strokeWidth={2} className="mr-1 inline size-3.5 align-[-2px]" />
                  Sends from {overview.channel.phone ?? overview.channel.name} to{" "}
                  {overview.audience.whatsapp}
                  {overview.audience.capped ? "+" : ""} subscribed WhatsApp contacts
                </>
              ) : (
                "No WhatsApp number connected — nothing can send until one is."
              )}
            </p>
          </div>
          {overview.channel && (overview.channels?.length ?? 0) > 1 ? (
            <SelectField
              aria-label="WhatsApp number"
              size="sm"
              className="w-56"
              disabled={savingChannel}
              value={overview.channel._id}
              options={overview.channels.map((channel) => ({
                value: channel._id,
                label: channel.phone ? `${channel.name} · ${channel.phone}` : channel.name,
              }))}
              onValueChange={async (channelId) => {
                if (!channelId || channelId === overview.channel?._id) return;
                setSavingChannel(true);
                try {
                  await setChannel({ workspaceId: workspace._id, channelId: channelId as Id<"channels"> });
                  await syncTemplates({ workspaceId: workspace._id }).catch(() => null);
                } catch (error) {
                  fail("Could not switch the number", error);
                } finally {
                  setSavingChannel(false);
                }
              }}
            />
          ) : null}
          {overview.desk ? (
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={<Link href={`/w/${workspace.slug}/agents/${overview.desk._id}`} />}
            >
              Tone and rules
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={creatingDesk}
              onClick={async () => {
                setCreatingDesk(true);
                try {
                  await ensureDesk({ workspaceId: workspace._id });
                } catch (error) {
                  fail("Could not set up the desk", error);
                } finally {
                  setCreatingDesk(false);
                }
              }}
            >
              {creatingDesk ? <Spinner /> : <HugeiconsIcon icon={SparklesIcon} strokeWidth={2} />} Set up the desk
            </Button>
          )}
        </div>
      ) : null}

      {overview && !overview.channel ? (
        <Alert>
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
          <AlertTitle>Connect WhatsApp first</AlertTitle>
          <AlertDescription>
            Marketing goes out from the workspace’s WhatsApp number. Add one under{" "}
            <Link className="underline" href={`/w/${workspace.slug}/channels`}>
              Channels
            </Link>{" "}
            and anything scheduled here will send from it.
          </AlertDescription>
        </Alert>
      ) : null}

      {deskBlocks?.marketing ? (
        <Alert>
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
          <AlertTitle>The marketing desk is not on your plan</AlertTitle>
          <AlertDescription>
            {deskBlocks.marketing} Until then nothing scheduled here sends.{" "}
            <Link className="underline" href={`/w/${workspace.slug}/billing?tab=plan`}>
              Billing
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      {children}
    </div>
  );
}
