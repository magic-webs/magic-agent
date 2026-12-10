"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useWorkspace } from "@/components/workspace-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { useAccess } from "@/components/use-access";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { toast } from "@/components/ui/toast";
import { TableSkeleton } from "@/components/skeletons";
import { SelectField } from "@/components/select-field";
import { useHourBucket } from "@/components/use-now";
import { ContactsExportButton } from "@/components/contacts-export-button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  Delete02Icon,
  FloppyDiskIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  RoboticIcon,
  Search01Icon,
  SignpostIcon,
  UserMultipleIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import { formatDistanceToNow } from "date-fns";
import { friendlyError } from "@/lib/errors";
import {
  CHANNEL_LABEL,
  ChannelGlyph,
  type ChannelKind,
} from "@/components/channel-mark";

/** A contacts row: the document plus the conversation it belongs to. */
type ContactRow = {
  _id: Id<"contacts">;
  name?: string;
  phone?: string;
  email?: string;
  company?: string;
  remark?: string;
  externalId: string;
  channelType: ChannelKind;
  lastSeenAt: number;
  conversationId: Id<"conversations"> | null;
  messageCount: number;
  handledBy: string | null;
  conversationStatus: "open" | "escalated" | "closed" | null;
  /** Where the follow-up desk filed the latest conversation. */
  leadStage: { name: string; outcome: "open" | "won" | "lost" } | null;
  leadNote: string | null;
  /** One entry per record book this person has something filed in. */
  records: Array<{
    bookId: string;
    recordId: Id<"records">;
    stage: string | null;
    reference: string;
    count: number;
  }>;
};

// A web visitor's id is a random string, which is no use as a label.
function displayName(contact: ContactRow): string {
  if (contact.name?.trim()) return contact.name;
  if (contact.phone?.trim()) return contact.phone;
  if (contact.channelType === "web") {
    return `Web visitor ${contact.externalId.slice(-4)}`;
  }
  if (
    contact.channelType === "instagram" ||
    contact.channelType === "telegram" ||
    contact.channelType === "messenger"
  ) {
    return `${CHANNEL_LABEL[contact.channelType]} user ${contact.externalId.slice(-4)}`;
  }
  return contact.externalId;
}

function Blank() {
  return <span className="text-muted-foreground">—</span>;
}

/**
 * The lead stage, as a badge that says which way it went.
 *
 * Only the two terminal outcomes get a colour. An open stage is the normal
 * case and there are as many of them as the workspace cares to define, so
 * tinting each one would need the leads page's whole palette out here to say
 * nothing the name does not already.
 */
function StageBadge({ stage }: { stage: NonNullable<ContactRow["leadStage"]> }) {
  return (
    <Badge
      variant={
        stage.outcome === "won"
          ? "default"
          : stage.outcome === "lost"
            ? "destructive"
            : "secondary"
      }
      className="max-w-full truncate"
      title={`Lead stage · ${stage.name}`}
    >
      {stage.name}
    </Badge>
  );
}

/**
 * What this person has in one record book: the stage their latest record is
 * at, and how many of them there are.
 *
 * A book with no stages — plenty are a thing that happened rather than a thing
 * in progress — reads "Filed", because "there is one" is still the answer to
 * the question the column asks. The reference is not shown: it is the string a
 * customer quotes back, not a status, and it belongs on the record itself. It
 * stays searchable from the box above.
 */
function RecordCell({
  row,
  stages,
}: {
  row: ContactRow["records"][number] | undefined;
  stages: string[];
}) {
  const updateRecord = useMutation(api.records.updateRecord);
  if (!row) return <Blank />;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {stages.length > 0 ? (
        <SelectField
          size="sm"
          className="w-36 max-w-36"
          aria-label={`Stage for ${row.reference}`}
          value={row.stage ?? ""}
          placeholder="—"
          options={[
            ...(row.stage && !stages.includes(row.stage)
              ? [{ value: row.stage, label: row.stage, disabled: true }]
              : []),
            ...stages.map((name) => ({ value: name, label: name })),
          ]}
          onValueChange={async (stage) => {
            if (!stage || stage === row.stage) return;
            try {
              await updateRecord({ recordId: row.recordId, stage });
              toast.add({ title: `Moved to ${stage}.`, type: "success" });
            } catch (error) {
              toast.add({ title: friendlyError(error, "Failed."), type: "error" });
            }
          }}
        />
      ) : (
        <Badge variant="outline" className="max-w-full truncate">
          Filed
        </Badge>
      )}
      {row.count > 1 ? (
        <span className="text-xs tabular-nums text-muted-foreground">
          ×{row.count}
        </span>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------

type Draft = {
  name: string;
  phone: string;
  email: string;
  company: string;
  remark: string;
};

type DialogProps = {
  contact: ContactRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function ViewContactDialog({
  contact,
  books,
  base,
  open,
  onOpenChange,
}: DialogProps & { books: Array<{ _id: string; pluralName: string }>; base: string }) {
  const details: Array<[string, React.ReactNode]> = [
    ["Channel", contact.channelType === "web" ? "Website widget" : CHANNEL_LABEL[contact.channelType]],
    ["Phone", contact.phone],
    ["Email", contact.email],
    ["Company", contact.company],
    ["Handled by", contact.handledBy],
    ["Lead stage", contact.leadStage ? <StageBadge stage={contact.leadStage} /> : null],
    ...contact.records.map((row): [string, React.ReactNode] => [
      books.find((book) => book._id === row.bookId)?.pluralName ?? "Record",
      `${row.reference}${row.stage ? ` · ${row.stage}` : ""}${row.count > 1 ? ` (×${row.count})` : ""}`,
    ]),
    ["Messages", contact.messageCount || null],
    ["Last seen", formatDistanceToNow(contact.lastSeenAt, { addSuffix: true })],
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{displayName(contact)}</DialogTitle>
          <DialogDescription>{contact.externalId}</DialogDescription>
        </DialogHeader>

        {contact.conversationId ? (
          <Button
            variant="outline"
            className="self-start"
            nativeButton={false}
            render={<Link href={`${base}/conversations?c=${contact.conversationId}`} />}
          >
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} /> Open conversation
          </Button>
        ) : null}

        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-1.5 text-sm">
          {details.map(([label, value], index) =>
            value ? (
              <div key={index} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </div>
            ) : null
          )}
        </dl>

        {contact.remark || contact.leadNote ? (
          <div className="flex flex-col gap-1">
            <Label className="text-xs text-muted-foreground">Remark</Label>
            <p className="text-sm whitespace-pre-wrap">{contact.remark || contact.leadNote}</p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DeleteContactsDialog({
  workspaceId,
  ids,
  open,
  onOpenChange,
  onDeleted,
}: {
  workspaceId: Id<"workspaces">;
  ids: Id<"contacts">[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const removeContacts = useMutation(api.contacts.remove);
  const [busy, setBusy] = useState(false);
  const one = ids.length === 1;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {one ? "Delete this contact?" : `Delete ${ids.length} contacts?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            Their conversations and messages are deleted with them, and they
            leave every marketing list. Records and orders they filed stay.
            This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              let deleted = 0;
              try {
                for (let at = 0; at < ids.length; at += DELETE_BATCH) {
                  const result = await removeContacts({
                    workspaceId,
                    contactIds: ids.slice(at, at + DELETE_BATCH),
                  });
                  deleted += result.deleted;
                }
                onOpenChange(false);
                toast.add({
                  title: deleted === 1 ? "Contact deleted." : `${deleted} contacts deleted.`,
                  type: "success",
                });
              } catch (error) {
                toast.add({
                  title: friendlyError(error, "Could not delete."),
                  type: "error",
                });
              } finally {
                if (deleted > 0) onDeleted();
                setBusy(false);
              }
            }}
          >
            {busy ? <Spinner /> : null} Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ContactMenu({
  contact,
  canDelete,
  onView,
  onEdit,
  onDelete,
}: {
  contact: ContactRow;
  canDelete: boolean;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-lg"
            variant="ghost"
            aria-label={`Actions for ${displayName(contact)}`}
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem onClick={onView}>
          <HugeiconsIcon icon={ViewIcon} strokeWidth={2} /> View
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={2} /> Edit
        </DropdownMenuItem>
        {canDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} /> Delete
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ContactDialog({ contact, open, onOpenChange: setOpen }: DialogProps) {
  const updateContact = useMutation(api.contacts.update);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>({
    name: contact.name ?? "",
    phone: contact.phone ?? "",
    email: contact.email ?? "",
    company: contact.company ?? "",
    remark: contact.remark ?? "",
  });

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setBusy(true);
    try {
      await updateContact({ contactId: contact._id, ...draft });
      toast.add({ title: "Contact saved", type: "success" });
      setOpen(false);
    } catch (error) {
      toast.add({
        title: "Save failed",
        description: friendlyError(error),
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{displayName(contact)}</DialogTitle>
          <DialogDescription>
            Agents pick up the name, phone, email and company when they talk to
            this person. The remark is for your team only and is never shown to
            the customer — it is also where the follow-up desk records why it
            messaged them.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ct-name">Name</Label>
              <Input
                id="ct-name"
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ct-phone">Phone</Label>
              <Input
                id="ct-phone"
                value={draft.phone}
                onChange={(event) => set("phone", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ct-email">Email</Label>
              <Input
                id="ct-email"
                type="email"
                value={draft.email}
                onChange={(event) => set("email", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ct-company">Company</Label>
              <Input
                id="ct-company"
                value={draft.company}
                onChange={(event) => set("company", event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ct-remark">Remark</Label>
            <Textarea
              id="ct-remark"
              rows={3}
              placeholder="Notes about this contact"
              value={draft.remark}
              onChange={(event) => set("remark", event.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy ? <Spinner /> : <HugeiconsIcon icon={FloppyDiskIcon} strokeWidth={2} />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------

// Filter options. "all" is the no-filter sentinel, as on Orders and
// Conversations.
const CHANNELS = [
  { value: "all", label: "All channels" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "instagram", label: "Instagram" },
  { value: "messenger", label: "Messenger" },
  { value: "rcs", label: "RCS" },
  { value: "telegram", label: "Telegram" },
  { value: "web", label: "Website" },
];

const KINDS: readonly string[] = ["whatsapp", "instagram", "messenger", "rcs", "telegram", "web"];

// The conversation's status, not the contact's — a contact has no state of its
// own. "none" picks out the people who have never sent a message, which is a
// real thing to want and which none of the three statuses can express.
const STATUSES = [
  { value: "all", label: "Any status" },
  { value: "open", label: "Open" },
  { value: "escalated", label: "Escalated" },
  { value: "closed", label: "Resolved" },
  { value: "none", label: "Never messaged" },
];

const WINDOWS = [
  { value: "all", label: "Any time" },
  { value: "1", label: "Last 24 hours" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
];

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 25;
const DELETE_BATCH = 20;

type Active = { kind: "view" | "edit"; contact: ContactRow; opened: number };

// The lead stage filter's fixed entries. The stages themselves are appended at
// render, since a workspace renames and adds to them.
const ANY_STAGE = { value: "all", label: "Any stage" };
const NO_STAGE = { value: "none", label: "Not filed yet" };

export default function ContactsPage() {
  const workspace = useWorkspace();
  const base = `/w/${workspace.slug}`;
  // A column per book, named by the workspace. The same names-only query the
  // sidebar reads, so this costs nothing extra on a page that already has it.
  const books = useCachedQuery(api.records.listBookLinks, {
    workspaceId: workspace._id,
  });
  const stages = useCachedQuery(api.leads.listStages, { workspaceId: workspace._id });

  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState("all");
  const [status, setStatus] = useState("all");
  const [stage, setStage] = useState("all");
  const [seen, setSeen] = useState("all");
  // The last-seen window needs the clock, and a render must not read it
  // directly. Hour granularity is ample for a 24-hour bucket and keeps the
  // value stable within a render pass.
  const now = useHourBucket();

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchDraft.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchDraft]);

  const seenSince = seen !== "all" ? now - Number(seen) * DAY_MS : undefined;
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [selected, setSelected] = useState<Set<Id<"contacts">>>(new Set());

  const filterKey = [search, channel, status, stage, seenSince].join("\n");
  const [filterFor, setFilterFor] = useState(filterKey);
  if (filterFor !== filterKey) {
    setFilterFor(filterKey);
    setCursors([null]);
    setPageIndex(0);
    setSelected(new Set());
  }

  const statusArg = (["open", "escalated", "closed", "none"] as const).find(
    (value) => value === status
  );
  const filterArgs = {
    search: search || undefined,
    channel: KINDS.includes(channel) ? (channel as ChannelKind) : undefined,
    status: statusArg,
    stage: stage !== "all" ? stage : undefined,
    seenSince,
  };
  const result = useCachedQuery(api.contacts.page, {
    workspaceId: workspace._id,
    ...filterArgs,
    paginationOpts: { numItems: PAGE_SIZE, cursor: cursors[pageIndex] },
  });

  const rows = (result?.page ?? []) as ContactRow[];
  const more = result !== undefined && !result.isDone;
  if (result && rows.length === 0 && !more && pageIndex > 0) setPageIndex(pageIndex - 1);
  const goNext = () => {
    if (!result || result.isDone) return;
    setCursors((prev) => [...prev.slice(0, pageIndex + 1), result.continueCursor]);
    setPageIndex((index) => index + 1);
  };

  const access = useAccess().access;
  const setLeadStageMany = useMutation(api.contacts.setLeadStageMany);
  const [active, setActive] = useState<Active | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Id<"contacts">[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const liveContact = active
    ? (rows.find((row) => row._id === active.contact._id) ?? active.contact)
    : null;

  const openDialog = (kind: Active["kind"], contact: ContactRow) => {
    setActive({ kind, contact, opened: Date.now() });
    setDialogOpen(true);
  };
  const askDelete = (ids: Id<"contacts">[]) => {
    setDeleting(ids);
    setDeleteOpen(true);
  };

  const pageIds = rows.map((row) => row._id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPage = pageIds.some((id) => selected.has(id));
  const toggle = (id: Id<"contacts">) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allOnPage) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const moveSelected = async (value: string) => {
    if (!value) return;
    const stageId = value === NO_STAGE.value ? undefined : (value as Id<"leadStages">);
    try {
      const { moved } = await setLeadStageMany({
        workspaceId: workspace._id,
        contactIds: [...selected],
        stageId,
      });
      setSelected(new Set());
      toast.add({
        title: `${moved} lead${moved === 1 ? "" : "s"} updated.`,
        type: "success",
      });
    } catch (error) {
      toast.add({ title: friendlyError(error, "Failed."), type: "error" });
    }
  };

  const filtered =
    Boolean(searchDraft.trim()) ||
    channel !== "all" ||
    status !== "all" ||
    stage !== "all" ||
    seen !== "all";

  const clear = () => {
    setSearchDraft("");
    setSearch("");
    setChannel("all");
    setStatus("all");
    setStage("all");
    setSeen("all");
  };

  // Drawn even where no contact has a record in them yet: an empty column says
  // the book exists and nobody is in it, which is the thing worth knowing.
  const columns = books ?? [];

  const stageOptions = useMemo(
    () => [
      ANY_STAGE,
      ...(stages ?? []).map((row) => ({ value: row.name, label: row.name })),
      NO_STAGE,
    ],
    [stages]
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          Contacts
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          People who have talked to your agents, who owns them, and what your
          team needs to remember.
        </p>
      </header>

      {/* No visible field labels, unlike the one- and two-filter pages: four of
          them would run the row wider than the table. Each select's resting
          option names its own dimension instead — "All channels", "Anyone",
          "Any status", "Any time" — with an aria-label for anyone who cannot
          see that. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs min-w-56">
          <HugeiconsIcon icon={Search01Icon} strokeWidth={2} className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchDraft}
            placeholder="Search name, number, owner or remark…"
            className="pl-7"
            onChange={(event) => setSearchDraft(event.target.value)}
          />
        </div>

        <SelectField
          aria-label="Filter by channel"
          value={channel}
          onValueChange={setChannel}
          options={CHANNELS}
        />

        <SelectField
          aria-label="Filter by conversation status"
          value={status}
          onValueChange={setStatus}
          options={STATUSES}
        />

        <SelectField
          aria-label="Filter by lead stage"
          value={stage}
          onValueChange={setStage}
          options={stageOptions}
        />

        <SelectField
          aria-label="Filter by when the contact was last seen"
          value={seen}
          onValueChange={setSeen}
          options={WINDOWS}
        />

        {filtered ? (
          <Button variant="ghost" onClick={clear}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} /> Clear
          </Button>
        ) : null}

        {/* Which of the two shapes this takes is the cue that a filter is on,
            once the row itself has scrolled out of sight. */}
        <span className="ml-auto text-sm tabular-nums text-muted-foreground">
          Page {pageIndex + 1}
        </span>

        <ContactsExportButton filter={filterArgs} books={columns} />
      </div>

      {selected.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          <SelectField
            size="sm"
            className="w-48"
            aria-label="Set the lead stage of the selected contacts"
            value=""
            placeholder="Set lead stage…"
            options={[
              ...(stages ?? []).map((row) => ({ value: row._id, label: row.name })),
              { value: NO_STAGE.value, label: "Clear stage" },
            ]}
            onValueChange={(value) => void moveSelected(value)}
          />
          {access.canDeleteChats ? (
            <Button
              size="sm"
              variant="outline"
              className="text-destructive"
              onClick={() => askDelete([...selected])}
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} /> Delete
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => setSelected(new Set())}
          >
            Clear
          </Button>
        </div>
      ) : null}

      {result === undefined ? (
        <TableSkeleton rows={8} columns={8 + columns.length} />
      ) : rows.length === 0 && more ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>No matches yet</EmptyTitle>
            <EmptyDescription>Only part of your contacts has been checked so far.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={goNext}>
              Keep looking
            </Button>
          </EmptyContent>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>
              {filtered ? "No contacts match" : "No contacts yet"}
            </EmptyTitle>
            <EmptyDescription>
              {filtered
                ? "Nothing here matches every filter at once. Widen one, or clear them all."
                : "Contacts appear here once someone talks to your agent on WhatsApp or the website widget."}
            </EmptyDescription>
          </EmptyHeader>
          {filtered ? (
            <EmptyContent>
              <Button variant="outline" onClick={clear}>
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} /> Clear filters
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-0">
                  <Checkbox
                    aria-label="Select every contact on this page"
                    checked={allOnPage}
                    indeterminate={someOnPage && !allOnPage}
                    onCheckedChange={toggleAll}
                  />
                </TableHead>
                <TableHead className="min-w-44">Name</TableHead>
                <TableHead className="min-w-40">Phone / Email</TableHead>
                <TableHead className="hidden lg:table-cell min-w-28">Handled by</TableHead>
                <TableHead className="min-w-28">Lead stage</TableHead>
                {columns.map((book) => (
                  <TableHead key={book._id} className="hidden lg:table-cell min-w-44">
                    {book.pluralName}
                  </TableHead>
                ))}
                <TableHead className="hidden xl:table-cell min-w-52">Remark</TableHead>
                <TableHead className="hidden md:table-cell min-w-24 text-right">
                  Last seen
                </TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((contact) => (
                <TableRow
                  key={contact._id}
                  data-state={selected.has(contact._id) ? "selected" : undefined}
                >
                  <TableCell>
                    <Checkbox
                      aria-label={`Select ${displayName(contact)}`}
                      checked={selected.has(contact._id)}
                      onCheckedChange={() => toggle(contact._id)}
                    />
                  </TableCell>
                  <TableCell className="max-w-56 min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="text-muted-foreground"
                        title={
                          contact.channelType === "web"
                            ? "Website widget"
                            : CHANNEL_LABEL[contact.channelType]
                        }
                      >
                        <ChannelGlyph type={contact.channelType} />
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">
                          {displayName(contact)}
                        </span>
                        {contact.company ? (
                          <span className="truncate text-xs text-muted-foreground">
                            {contact.company}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>

                  <TableCell>
                    <div className="flex flex-col text-sm">
                      {contact.phone ? <span>{contact.phone}</span> : null}
                      {contact.email ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {contact.email}
                        </span>
                      ) : null}
                      {!contact.phone && !contact.email ? <Blank /> : null}
                    </div>
                  </TableCell>

                  <TableCell className="hidden lg:table-cell text-sm">
                    {/* Not stored — this is whichever agent the conversation's
                        last handoff left in charge. */}
                    {contact.handledBy ? (
                      <span className="flex items-center gap-1.5">
                        <HugeiconsIcon icon={RoboticIcon} strokeWidth={2} className="size-3.5 text-muted-foreground" />
                        {contact.handledBy}
                      </span>
                    ) : (
                      <Blank />
                    )}
                  </TableCell>

                  <TableCell className="max-w-40 min-w-0">
                    {contact.leadStage ? (
                      <StageBadge stage={contact.leadStage} />
                    ) : contact.conversationId ? (
                      <span
                        className="flex items-center gap-1.5 text-xs text-muted-foreground"
                        title="The desk reads a conversation an hour after it goes quiet."
                      >
                        <HugeiconsIcon icon={SignpostIcon} strokeWidth={2} className="size-3.5" /> Not reviewed
                      </span>
                    ) : (
                      <Blank />
                    )}
                  </TableCell>

                  {columns.map((book) => (
                    <TableCell
                      key={book._id}
                      className="hidden lg:table-cell"
                    >
                      <RecordCell
                        row={contact.records.find(
                          (row) => row.bookId === book._id
                        )}
                        stages={book.stages}
                      />
                    </TableCell>
                  ))}

                  <TableCell className="hidden xl:table-cell max-w-64 min-w-0">
                    {contact.remark ? (
                      <span
                        className="line-clamp-2 text-sm text-muted-foreground"
                        title={contact.remark}
                      >
                        {contact.remark}
                      </span>
                    ) : contact.leadNote ? (
                      <span
                        className="flex min-w-0 items-start gap-1.5 text-sm text-muted-foreground italic"
                        title={`Follow-up desk · ${contact.leadNote}`}
                      >
                        <HugeiconsIcon icon={SignpostIcon} strokeWidth={2} className="mt-0.5 size-3.5 shrink-0" />
                        <span className="line-clamp-2">{contact.leadNote}</span>
                      </span>
                    ) : (
                      <Blank />
                    )}
                  </TableCell>

                  <TableCell className="hidden md:table-cell text-right text-xs whitespace-nowrap text-muted-foreground">
                    {formatDistanceToNow(contact.lastSeenAt, {
                      addSuffix: true,
                    })}
                  </TableCell>

                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {contact.conversationId ? (
                        <Button
                          size="icon-lg"
                          variant="ghost"
                          aria-label={`Open the conversation with ${displayName(contact)}`}
                          title={`Open conversation · ${contact.messageCount} messages`}
                          nativeButton={false}
                          render={
                            <Link
                              href={`${base}/conversations?c=${contact.conversationId}`}
                            />
                          }
                        >
                          <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} />
                        </Button>
                      ) : (
                        <Button
                          size="icon-lg"
                          variant="ghost"
                          aria-label="No conversation yet"
                          title="This contact has not sent a message yet"
                          disabled
                        >
                          <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} />
                        </Button>
                      )}
                      <ContactMenu
                        contact={contact}
                        canDelete={access.canDeleteChats}
                        onView={() => openDialog("view", contact)}
                        onEdit={() => openDialog("edit", contact)}
                        onDelete={() => askDelete([contact._id])}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {result && (pageIndex > 0 || more) ? (
        <div className="flex items-center justify-end gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={pageIndex === 0}
            onClick={() => setPageIndex((index) => index - 1)}
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} /> Previous
          </Button>
          <Button size="sm" variant="outline" disabled={!more} onClick={goNext}>
            Next <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} />
          </Button>
        </div>
      ) : null}

      {active && liveContact && active.kind === "view" ? (
        <ViewContactDialog
          key={active.opened}
          contact={liveContact}
          books={columns}
          base={base}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      ) : null}
      {active && liveContact && active.kind === "edit" ? (
        <ContactDialog
          key={active.opened}
          contact={liveContact}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      ) : null}
      <DeleteContactsDialog
        workspaceId={workspace._id}
        ids={deleting}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() =>
          setSelected(
            (prev) => new Set([...prev].filter((id) => !deleting.includes(id)))
          )
        }
      />
    </div>
  );
}
