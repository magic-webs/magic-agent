"use client";

import { useState } from "react";
import { useConvex } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { useWorkspace } from "@/components/workspace-provider";
import { useAccess } from "@/components/use-access";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { CHANNEL_LABEL, type ChannelKind } from "@/components/channel-mark";
import { downloadCsv, toCsv } from "@/lib/csv";
import { friendlyError } from "@/lib/errors";
import { HugeiconsIcon } from "@hugeicons/react";
import { FileExportIcon } from "@hugeicons/core-free-icons";

const PAGE = 200;

type PageArgs = FunctionArgs<typeof api.contacts.page>;
type Page = FunctionReturnType<typeof api.contacts.page>;
type Filter = Omit<PageArgs, "workspaceId" | "paginationOpts">;

const STATUS_LABEL = { open: "Open", escalated: "Escalated", closed: "Resolved" } as const;

function stamp(time: number) {
  return new Date(time).toISOString().slice(0, 16).replace("T", " ");
}

export function ContactsExportButton({
  filter,
  books,
}: {
  filter: Filter;
  books: Array<{ _id: string; pluralName: string }>;
}) {
  const workspace = useWorkspace();
  const canExport = useAccess().access.canExport;
  const convex = useConvex();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const contacts: Page["page"] = [];
      let cursor: string | null = null;
      for (;;) {
        const result: Page = await convex.query(api.contacts.page, {
          workspaceId: workspace._id,
          ...filter,
          paginationOpts: { numItems: PAGE, cursor },
        });
        contacts.push(...result.page);
        if (result.isDone) break;
        cursor = result.continueCursor;
      }

      if (contacts.length === 0) {
        toast.add({ title: "Nothing to export", description: "No contacts match the filters." });
        return;
      }

      const header = [
        "name",
        "channel",
        "phone",
        "email",
        "company",
        "handled by",
        "status",
        "lead stage",
        ...books.map((book) => book.pluralName),
        "remark",
        "follow-up note",
        "messages",
        "last seen",
        "added",
        "id",
      ];
      const lines = contacts.map((contact) => {
        const channel = contact.channelType as ChannelKind;
        return [
          contact.name ?? "",
          channel === "web" ? "Website" : CHANNEL_LABEL[channel],
          contact.phone ?? "",
          contact.email ?? "",
          contact.company ?? "",
          contact.handledBy ?? "",
          contact.conversationStatus ? STATUS_LABEL[contact.conversationStatus] : "Never messaged",
          contact.leadStage?.name ?? "",
          ...books.map((book) => {
            const row = contact.records.find((record) => record.bookId === book._id);
            if (!row) return "";
            return [row.reference, row.stage, row.count > 1 ? `×${row.count}` : null]
              .filter(Boolean)
              .join(" · ");
          }),
          contact.remark ?? "",
          contact.leadNote ?? "",
          String(contact.messageCount),
          stamp(contact.lastSeenAt),
          stamp(contact.createdAt),
          contact.externalId,
        ];
      });

      const day = new Date().toISOString().slice(0, 10);
      downloadCsv(`${workspace.slug}-contacts-${day}.csv`, toCsv([header, ...lines]));
      toast.add({
        title: `${contacts.length} ${contacts.length === 1 ? "contact" : "contacts"} exported`,
        type: "success",
      });
    } catch (error) {
      toast.add({
        title: "Could not export the contacts",
        description: friendlyError(error),
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  if (!canExport) return null;
  return (
    <Button variant="outline" disabled={busy} onClick={() => void run()}>
      {busy ? <Spinner /> : <HugeiconsIcon icon={FileExportIcon} strokeWidth={2} />} Export
    </Button>
  );
}
