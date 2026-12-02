"use client";

import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useCachedQuery } from "@/lib/use-cached-query";
import { formatBytes, StorageMeter } from "@/components/storage-meter";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const LABELS = {
  images: "Images",
  videos: "Videos",
  documents: "Documents",
  voice: "Voice",
  catalogue: "Catalogue",
} as const;

export function StorageCard({ workspaceId }: { workspaceId: Id<"workspaces"> }) {
  const usage = useCachedQuery(api.storage.usage, { workspaceId });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Storage</CardTitle>
        <CardDescription>
          The media this workspace keeps: catalogue images and brochures, files
          your team sends in chats, ad images, voice replies and Telegram media.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {usage === undefined ? (
          <Skeleton className="h-52 w-full max-w-[420px] rounded-[20px]" />
        ) : (
          <>
            <StorageMeter bands={usage.kinds} capBytes={usage.capBytes} />
            <dl className="grid max-w-[420px] grid-cols-[1fr_auto_auto] gap-x-6 gap-y-2 text-sm">
              {usage.kinds.map((band) => (
                <div key={band.kind} className="contents">
                  <dt className="text-muted-foreground">{LABELS[band.kind]}</dt>
                  <dd className="text-right tabular-nums text-muted-foreground">
                    {band.files} {band.files === 1 ? "file" : "files"}
                  </dd>
                  <dd className="text-right font-medium tabular-nums">{formatBytes(band.bytes)}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <p className="text-sm text-muted-foreground">
          Photos, videos and documents customers send on WhatsApp stay with
          WhatsApp and are not counted here.
        </p>
      </CardContent>
    </Card>
  );
}
