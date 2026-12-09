"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAction, useMutation } from "convex/react";
import { useCachedQuery } from "@/lib/use-cached-query";
import { useDebounced } from "@/components/use-debounced";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { RECORD_EVENTS, recordToolNames } from "@/convex/lib/records";
import type { RecordEvent } from "@/convex/lib/records";
import {
  FieldListEditor,
  type CollectedField,
} from "@/components/field-list-editor";
import { KeyValueEditor } from "@/components/editors";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { SelectField } from "@/components/select-field";
import { ExportRecordsButton } from "@/components/export-records-button";
import { ImportRecordsDialog } from "@/components/records/import-records-dialog";
import { InboundWebhookCard } from "@/components/records/inbound-webhook-card";
import { useSession } from "@/components/use-session";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { toast } from "@/components/ui/toast";
import { TableSkeleton } from "@/components/skeletons";
import { PaymentLinkDialog } from "@/components/payments/payment-link-dialog";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowLeft01Icon,
  ArrowLeft02Icon,
  ArrowRight01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  Delete02Icon,
  Download04Icon,
  FolderOpenIcon,
  Megaphone01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Radio02Icon,
  RefreshIcon,
  RupeeIcon,
  SentIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import { friendlyError } from "@/lib/errors";

type Book = Doc<"recordBooks">;

type BookDraft = {
  name: string;
  pluralName: string;
  purpose: string;
  referencePrefix: string;
  referenceStyle: "random" | "serial";
  fields: CollectedField[];
  stages: StageDraft[];
  allowLookup: boolean;
  allowUpdate: boolean;
};
type StageDraft = { name: string; from: string | null };
type RecordRow = Doc<"records"> & {
  filedBy: string | null;
  threadId: Id<"conversations"> | null;
};

function provenance(row: RecordRow): string {
  if (row.source === "manual") return "Added by your team";
  if (row.source === "form") return "Submitted on Magic Forms";
  if (row.source === "import") return "Imported from a file";
  if (row.source === "webhook") return "Received from another system";
  return `Collected by ${row.filedBy ?? "an agent"} on ${row.source}`;
}

function detailsOf(row: Doc<"records">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of row.values) out[pair.key] = pair.value;
  return out;
}

function personLine(row: Doc<"records">): string {
  const person = row.person;
  if (!person) return "—";
  return person.name || person.phone || person.email || person.company || "—";
}

function RowStage({ row, stages }: { row: RecordRow; stages: string[] }) {
  const updateRecord = useMutation(api.records.updateRecord);
  return (
    <SelectField
      size="sm"
      className="w-40"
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
          await updateRecord({ recordId: row._id, stage });
          toast.add({ title: `Moved to ${stage}.`, type: "success" });
        } catch (error) {
          toast.add({ title: friendlyError(error, "Failed."), type: "error" });
        }
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// One filed record
// ---------------------------------------------------------------------------

type DialogProps = {
  book: Book;
  row: RecordRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function ViewRecordDialog({
  book,
  row,
  base,
  open,
  onOpenChange,
}: DialogProps & { base: string }) {
  const updateRecord = useMutation(api.records.updateRecord);
  const [stage, setStage] = useState(row.stage ?? "");
  const details = detailsOf(row);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="font-mono">
            {row.serialNumber ? `#${row.serialNumber} · ` : ""}
            {row.reference}
          </DialogTitle>
          <DialogDescription>
            {provenance(row)} · {new Date(row.createdAt).toLocaleString()}
          </DialogDescription>
        </DialogHeader>

        {row.threadId ? (
          <Button
            variant="outline"
            className="self-start"
            nativeButton={false}
            render={<Link href={`${base}/conversations?c=${row.threadId}`} />}
          >
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} /> Open conversation
          </Button>
        ) : null}

        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
          {row.person ? (
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">About</Label>
              <p className="text-sm">
                {[
                  row.person.name,
                  row.person.phone,
                  row.person.email,
                  row.person.company,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          ) : null}

          <div className="flex flex-col gap-1">
            <Label className="text-xs text-muted-foreground">Details</Label>
            <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-1.5 text-sm">
              {/* The book's own order first, so two records read the same way
                  down the page even when one was filed before a field existed. */}
              {book.fields.map((field) =>
                details[field.key] === undefined ? null : (
                  <div key={field.key} className="contents">
                    <dt className="text-muted-foreground">{field.label}</dt>
                    <dd>{details[field.key]}</dd>
                  </div>
                )
              )}
              {row.values
                .filter(
                  (pair) => !book.fields.some((field) => field.key === pair.key)
                )
                .map((pair) => (
                  <div key={pair.key} className="contents">
                    <dt className="text-muted-foreground">
                      {pair.key}
                      <Badge variant="outline" className="ml-1.5 text-[10px]">
                        extra
                      </Badge>
                    </dt>
                    <dd>{pair.value}</dd>
                  </div>
                ))}
            </dl>
          </div>

          {row.notes ? (
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">Notes</Label>
              <p className="whitespace-pre-wrap text-sm">{row.notes}</p>
            </div>
          ) : null}

          {book.stages.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="record-stage">Stage</Label>
              <div className="flex gap-2">
                <SelectField
                  id="record-stage"
                  className="flex-1"
                  value={stage}
                  onValueChange={setStage}
                  options={book.stages.map((name) => ({
                    value: name,
                    label: name,
                  }))}
                />
                <Button
                  variant="outline"
                  disabled={stage === (row.stage ?? "")}
                  onClick={async () => {
                    try {
                      await updateRecord({ recordId: row._id, stage });
                      toast.add({
                        title: `Moved to ${stage}.`,
                        type: "success",
                      });
                    } catch (error) {
                      toast.add({
                        title: friendlyError(error, "Failed."),
                        type: "error",
                      });
                    }
                  }}
                >
                  Move
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Moving it fires the <code>record_stage_changed</code> event.
              </p>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RecordFields({
  book,
  values,
  onChange,
}: {
  book: Book;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  return book.fields.map((field) => (
    <div key={field.key} className="flex flex-col gap-1.5">
      <Label htmlFor={`f-${field.key}`}>
        {field.label}
        {field.required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {field.type === "select" && field.options?.length ? (
        <SelectField
          id={`f-${field.key}`}
          value={values[field.key] ?? ""}
          onValueChange={(next) => onChange(field.key, next)}
          options={field.options.map((option) => ({
            value: option,
            label: option,
          }))}
          placeholder="Choose…"
        />
      ) : (
        <Input
          id={`f-${field.key}`}
          type={field.type === "date" ? "date" : "text"}
          value={values[field.key] ?? ""}
          placeholder={field.example}
          onChange={(event) => onChange(field.key, event.target.value)}
        />
      )}
    </div>
  ));
}

const clean = (value: string) => value.trim() || undefined;

function EditRecordDialog({ book, row, open, onOpenChange }: DialogProps) {
  const updateRecord = useMutation(api.records.updateRecord);
  const [person, setPerson] = useState({
    name: row.person?.name ?? "",
    phone: row.person?.phone ?? "",
    email: row.person?.email ?? "",
    company: row.person?.company ?? "",
  });
  const [values, setValues] = useState<Record<string, string>>(() =>
    detailsOf(row)
  );
  const [notes, setNotes] = useState(row.notes ?? "");
  const [stage, setStage] = useState(row.stage ?? "");
  const [saving, setSaving] = useState(false);

  const extras = row.values.filter(
    (pair) => !book.fields.some((field) => field.key === pair.key)
  );
  const missing = book.fields.some(
    (field) => field.required && !values[field.key]?.trim()
  );
  const setValue = (key: string, value: string) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      await updateRecord({
        recordId: row._id,
        person: {
          name: clean(person.name),
          phone: clean(person.phone),
          email: clean(person.email),
          company: clean(person.company),
        },
        values: Object.entries(values)
          .map(([key, value]) => ({ key, value: value.trim() }))
          .filter((pair) => pair.value),
        notes,
        stage: stage && stage !== row.stage ? stage : undefined,
      });
      onOpenChange(false);
      toast.add({ title: "Saved.", type: "success" });
    } catch (error) {
      toast.add({
        title: friendlyError(error, "Could not save."),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono">Edit {row.reference}</DialogTitle>
          <DialogDescription>{provenance(row)}</DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
          <div className="grid gap-2 sm:grid-cols-2">
            {(["name", "phone", "email", "company"] as const).map((key) => (
              <Input
                key={key}
                aria-label={key}
                placeholder={key[0].toUpperCase() + key.slice(1)}
                value={person[key]}
                onChange={(event) =>
                  setPerson((prev) => ({ ...prev, [key]: event.target.value }))
                }
              />
            ))}
          </div>

          <Separator />

          <RecordFields book={book} values={values} onChange={setValue} />

          {extras.map((pair) => (
            <div key={pair.key} className="flex flex-col gap-1.5">
              <Label htmlFor={`x-${pair.key}`}>
                {pair.key}
                <Badge variant="outline" className="ml-1.5 text-[10px]">
                  extra
                </Badge>
              </Label>
              <Input
                id={`x-${pair.key}`}
                value={values[pair.key] ?? ""}
                onChange={(event) => setValue(pair.key, event.target.value)}
              />
            </div>
          ))}

          {book.stages.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-stage">Stage</Label>
              <SelectField
                id="edit-stage"
                value={stage}
                onValueChange={setStage}
                options={book.stages.map((name) => ({ value: name, label: name }))}
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-notes">Notes</Label>
            <Textarea
              id="edit-notes"
              rows={2}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving || missing} onClick={() => void save()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteRecordsDialog({
  book,
  ids,
  open,
  onOpenChange,
  onDeleted,
}: {
  book: Book;
  ids: Id<"records">[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const removeRecords = useMutation(api.records.removeRecords);
  const [busy, setBusy] = useState(false);
  const one = ids.length === 1;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {one
              ? `Delete this ${book.name.toLowerCase()}?`
              : `Delete ${ids.length} ${book.pluralName.toLowerCase()}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {one ? "It is" : "They are"} removed from this list, and agents can
            no longer look {one ? "it" : "them"} up. This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const { deleted } = await removeRecords({
                  bookId: book._id,
                  recordIds: ids,
                });
                onOpenChange(false);
                onDeleted();
                toast.add({
                  title: deleted === 1 ? "Deleted." : `${deleted} deleted.`,
                  type: "success",
                });
              } catch (error) {
                toast.add({
                  title: friendlyError(error, "Could not delete."),
                  type: "error",
                });
              } finally {
                setBusy(false);
              }
            }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RecordMenu({
  row,
  canDelete,
  onView,
  onEdit,
  onDelete,
}: {
  row: RecordRow;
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
            aria-label={`Actions for ${row.reference}`}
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

// ---------------------------------------------------------------------------
// Adding one by hand
// ---------------------------------------------------------------------------

function AddRecordDialog({ book }: { book: Book }) {
  const createRecord = useMutation(api.records.createRecord);
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState({ name: "", phone: "", email: "" });
  const [values, setValues] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const created = await createRecord({
        bookId: book._id,
        person:
          person.name || person.phone || person.email
            ? {
                name: person.name || undefined,
                phone: person.phone || undefined,
                email: person.email || undefined,
              }
            : undefined,
        values: Object.entries(values)
          .filter(([, value]) => value.trim())
          .map(([key, value]) => ({ key, value: value.trim() })),
        notes: notes.trim() || undefined,
      });
      setOpen(false);
      setPerson({ name: "", phone: "", email: "" });
      setValues({});
      setNotes("");
      toast.add({
        title: created.serialNumber
          ? `${book.name} #${created.serialNumber} added.`
          : `${book.name} added.`,
        type: "success",
      });
    } catch (error) {
      toast.add({
        title: friendlyError(error, "Could not add it."),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline">
            <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> Add {book.name.toLowerCase()}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a {book.name.toLowerCase()}</DialogTitle>
          <DialogDescription>
            For one that came in by phone or in person. It gets a reference and
            fires the same events as one an agent files.
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              placeholder="Name"
              value={person.name}
              onChange={(event) =>
                setPerson((prev) => ({ ...prev, name: event.target.value }))
              }
            />
            <Input
              placeholder="Phone"
              value={person.phone}
              onChange={(event) =>
                setPerson((prev) => ({ ...prev, phone: event.target.value }))
              }
            />
            <Input
              placeholder="Email"
              value={person.email}
              onChange={(event) =>
                setPerson((prev) => ({ ...prev, email: event.target.value }))
              }
            />
          </div>

          <Separator />

          <RecordFields
            book={book}
            values={values}
            onChange={(key, value) =>
              setValues((prev) => ({ ...prev, [key]: value }))
            }
          />

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="record-notes">Notes</Label>
            <Textarea
              id="record-notes"
              rows={2}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Where the events go
// ---------------------------------------------------------------------------

type HookForm = {
  name: string;
  url: string;
  secret: string;
  events: RecordEvent[];
  headers: Array<{ key: string; value: string }>;
};

const BLANK_HOOK: HookForm = {
  name: "",
  url: "",
  secret: "",
  events: ["filed"],
  headers: [],
};

function WebhookDialog({
  book,
  existing,
  trigger,
}: {
  book: Book;
  existing?: Doc<"recordWebhooks">;
  trigger: React.ReactElement;
}) {
  const createWebhook = useMutation(api.records.createWebhook);
  const updateWebhook = useMutation(api.records.updateWebhook);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<HookForm>(
    existing
      ? {
          name: existing.name,
          url: existing.url,
          secret: existing.secret ?? "",
          events: existing.events,
          headers: existing.headers,
        }
      : BLANK_HOOK
  );
  const [saving, setSaving] = useState(false);

  const toggleEvent = (event: RecordEvent) =>
    setForm((prev) => ({
      ...prev,
      events: prev.events.includes(event)
        ? prev.events.filter((current) => current !== event)
        : [...prev.events, event],
    }));

  const save = async () => {
    setSaving(true);
    try {
      if (existing) {
        await updateWebhook({
          webhookId: existing._id,
          name: form.name,
          url: form.url,
          secret: form.secret,
          events: form.events,
          headers: form.headers,
        });
      } else {
        await createWebhook({
          bookId: book._id,
          name: form.name,
          url: form.url,
          secret: form.secret || undefined,
          events: form.events,
          headers: form.headers,
        });
        setForm(BLANK_HOOK);
      }
      setOpen(false);
      toast.add({
        title: existing ? "Saved." : "Destination added.",
        type: "success",
      });
    } catch (error) {
      toast.add({
        title: friendlyError(error, "Could not save."),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existing ? "Edit destination" : "Send these somewhere"}
          </DialogTitle>
          <DialogDescription>
            Every {book.name.toLowerCase()} event is POSTed as JSON to this
            address.
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="hook-name">Name</Label>
            <Input
              id="hook-name"
              value={form.name}
              placeholder="Webhook name"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="hook-url">Address</Label>
            <Input
              id="hook-url"
              value={form.url}
              placeholder="Webhook address"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, url: event.target.value }))
              }
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label>Send when</Label>
            {RECORD_EVENTS.map((event) => (
              <label
                key={event.value}
                className="flex items-start gap-3 rounded-md border border-border p-2"
              >
                <Switch
                  size="sm"
                  className="mt-0.5"
                  checked={form.events.includes(event.value)}
                  onCheckedChange={() => toggleEvent(event.value)}
                />
                <span className="flex flex-col">
                  <span className="text-sm font-medium">{event.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {event.hint} Arrives as <code>record_{event.value}</code>.
                  </span>
                </span>
              </label>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="hook-secret">Signing secret</Label>
            <Input
              id="hook-secret"
              value={form.secret}
              placeholder="Optional"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, secret: event.target.value }))
              }
            />
            <p className="text-xs text-muted-foreground">
              With one set, each delivery carries an{" "}
              <code>X-Magic-Signature: sha256=…</code> header — an HMAC of the
              body. Check it at the other end and nobody can forge a{" "}
              {book.name.toLowerCase()}.
            </p>
          </div>

          <KeyValueEditor
            label="Extra headers"
            description="For an endpoint that wants an API key or a bearer token."
            value={form.headers}
            onChange={(next) => setForm((prev) => ({ ...prev, headers: next }))}
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={saving || !form.url.trim()}
            onClick={() => void save()}
          >
            {existing ? "Save" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WebhooksTab({ book }: { book: Book }) {
  const hooks = useCachedQuery(api.records.listWebhooks, { bookId: book._id });
  const deliveries = useCachedQuery(api.records.listDeliveries, {
    bookId: book._id,
    limit: 25,
  });
  const updateWebhook = useMutation(api.records.updateWebhook);
  const removeWebhook = useMutation(api.records.removeWebhook);
  const sendTest = useAction(api.records.sendTestWebhook);
  const resend = useAction(api.records.resendDelivery);
  const [testing, setTesting] = useState<Id<"recordWebhooks"> | null>(null);
  const [resending, setResending] = useState<Id<"webhookEvents"> | null>(
    null
  );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Destinations</CardTitle>
              <CardDescription>
                Where {book.pluralName.toLowerCase()} go as they happen. Your
                workspace webhook on the settings page already receives every
                one of these — these are additional places to send them.
              </CardDescription>
            </div>
            <WebhookDialog
              book={book}
              trigger={
                <Button variant="outline">
                  <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> Add destination
                </Button>
              }
            />
          </div>
        </CardHeader>
        <CardContent>
          {hooks === undefined ? (
            <Spinner />
          ) : hooks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing subscribed yet.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {hooks.map((hook) => (
                <div
                  key={hook._id}
                  className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{hook.name}</span>
                      {hook.events.map((event) => (
                        <Badge key={event} variant="outline">
                          {event.replace("_", " ")}
                        </Badge>
                      ))}
                      {hook.secret ? (
                        <Badge variant="secondary">signed</Badge>
                      ) : null}
                    </div>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {hook.url}
                    </span>
                    {hook.lastStatus ? (
                      <span
                        className={
                          hook.lastStatus === "sent"
                            ? "text-xs text-muted-foreground"
                            : "text-xs text-destructive"
                        }
                      >
                        Last delivery{" "}
                        {hook.lastDeliveredAt
                          ? new Date(hook.lastDeliveredAt).toLocaleString()
                          : ""}
                        : {hook.lastStatus}
                        {hook.lastResponseStatus
                          ? ` (${hook.lastResponseStatus})`
                          : ""}
                        {hook.lastError ? ` — ${hook.lastError}` : ""}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1">
                    <Switch
                      checked={hook.enabled}
                      aria-label={`${hook.name} enabled`}
                      onCheckedChange={(checked) =>
                        void updateWebhook({
                          webhookId: hook._id,
                          enabled: checked,
                        })
                      }
                    />
                    <Button
                      size="icon-lg"
                      variant="ghost"
                      aria-label="Send test"
                      disabled={testing === hook._id}
                      onClick={async () => {
                        setTesting(hook._id);
                        try {
                          const result = await sendTest({
                            webhookId: hook._id,
                          });
                          if (result.success)
                            toast.add({
                              title: "Test delivered.",
                              type: "success",
                            });
                          else
                            toast.add({
                              title:
                                result.error ?? "The endpoint rejected it.",
                              type: "error",
                            });
                        } catch (error) {
                          toast.add({
                            title: friendlyError(error, "Failed."),
                            type: "error",
                          });
                        } finally {
                          setTesting(null);
                        }
                      }}
                    >
                      {testing === hook._id ? (
                        <Spinner />
                      ) : (
                        <HugeiconsIcon icon={SentIcon} strokeWidth={2} />
                      )}
                    </Button>
                    <WebhookDialog
                      book={book}
                      existing={hook}
                      trigger={
                        <Button size="sm" variant="ghost">
                          Edit
                        </Button>
                      }
                    />
                    <Button
                      size="icon-lg"
                      variant="ghost"
                      aria-label={`Remove ${hook.name}`}
                      onClick={() =>
                        void removeWebhook({ webhookId: hook._id })
                      }
                    >
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent deliveries</CardTitle>
          <CardDescription>
            Every attempt for this record, newest first — including the ones
            that went to your workspace webhook.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {deliveries === undefined ? (
            <Spinner />
          ) : deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing sent yet. File one, or send a test above.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead className="hidden sm:table-cell">Event</TableHead>
                  {/* A destination is a full URL and the widest thing in the
                      row; the event name and the result are what a failed
                      delivery is read for. */}
                  <TableHead className="hidden lg:table-cell">To</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.map((delivery) => (
                  <TableRow key={delivery._id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {new Date(delivery.createdAt).toLocaleString()}
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs sm:table-cell">
                      {delivery.event}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {delivery.destination ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          delivery.status === "sent"
                            ? "secondary"
                            : delivery.status === "skipped"
                              ? "outline"
                              : "destructive"
                        }
                      >
                        {delivery.status}
                        {delivery.responseStatus
                          ? ` ${delivery.responseStatus}`
                          : ""}
                      </Badge>
                      {delivery.error ? (
                        <p className="mt-0.5 max-w-sm truncate text-xs text-muted-foreground">
                          {delivery.error}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      {delivery.canResend ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={resending !== null}
                          onClick={async () => {
                            setResending(delivery._id);
                            try {
                              const result = await resend({
                                deliveryId: delivery._id,
                              });
                              if (result.success)
                                toast.add({
                                  title:
                                    result.sent > 1
                                      ? `Resent to ${result.sent} destinations.`
                                      : "Resent.",
                                  type: "success",
                                });
                              else
                                toast.add({
                                  title:
                                    result.error ?? "The endpoint rejected it.",
                                  type: "error",
                                });
                            } catch (error) {
                              toast.add({
                                title: friendlyError(error, "Failed."),
                                type: "error",
                              });
                            } finally {
                              setResending(null);
                            }
                          }}
                        >
                          {resending === delivery._id ? (
                            <Spinner />
                          ) : (
                            <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} />
                          )}
                          Resend
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Purpose({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 160;
  return (
    <div className="mt-1 max-w-2xl text-sm text-muted-foreground">
      <p className={open ? undefined : "line-clamp-2"}>{text}</p>
      {long ? (
        <button
          type="button"
          className="mt-0.5 text-xs font-medium text-foreground underline-offset-4 hover:underline"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

function StageListEditor({
  value,
  onChange,
}: {
  value: StageDraft[];
  onChange: (next: StageDraft[]) => void;
}) {
  const [adding, setAdding] = useState("");

  const add = () => {
    const name = adding.trim();
    if (!name) return;
    onChange([...value, { name, from: null }]);
    setAdding("");
  };

  return (
    <div className="flex flex-col gap-2">
      <div>
        <Label className="text-sm font-medium">Stages</Label>
        <p className="mt-0.5 text-sm text-muted-foreground">
          What one of these moves through after it is filed. The first is where a
          new one starts. Leave empty if it is simply a thing that happened.
          Renaming a stage moves the records already at it.
        </p>
      </div>

      {value.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {value.map((stage, index) => (
            <li key={index} className="flex items-center gap-2">
              <Input
                value={stage.name}
                aria-label={`Stage ${index + 1}`}
                onChange={(event) =>
                  onChange(
                    value.map((item, i) =>
                      i === index ? { ...item, name: event.target.value } : item
                    )
                  )
                }
              />
              {stage.from && stage.from !== stage.name.trim() ? (
                <span className="shrink-0 text-xs text-muted-foreground">
                  was {stage.from}
                </span>
              ) : null}
              <Button
                type="button"
                size="icon-lg"
                variant="ghost"
                aria-label={`Remove ${stage.name}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex gap-2">
        <Input
          value={adding}
          placeholder="Stage name"
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={add}>
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} /> Add
        </Button>
      </div>
    </div>
  );
}

const PAGE_SIZE = 25;

type Active = { kind: "view" | "edit"; row: RecordRow; opened: number };

function FiledRecords({
  book,
  base,
  isAdmin,
}: {
  book: Book;
  base: string;
  isAdmin: boolean;
}) {
  const moveRecords = useMutation(api.records.moveRecords);
  const paymentsConnected = useCachedQuery(api.payments.isConnected, {
    workspaceId: book.workspaceId,
  });

  const [stageFilter, setStageFilter] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search.trim());
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [selected, setSelected] = useState<Set<Id<"records">>>(new Set());

  const filterKey = `${stageFilter}\n${debouncedSearch}`;
  const [filterFor, setFilterFor] = useState(filterKey);
  if (filterFor !== filterKey) {
    setFilterFor(filterKey);
    setCursors([null]);
    setPageIndex(0);
    setSelected(new Set());
  }

  const result = useCachedQuery(api.records.listRecordsPage, {
    bookId: book._id,
    stage: stageFilter || undefined,
    search: debouncedSearch || undefined,
    paginationOpts: { numItems: PAGE_SIZE, cursor: cursors[pageIndex] },
  });
  const rows = result?.page;
  if (rows && rows.length === 0 && pageIndex > 0) setPageIndex(pageIndex - 1);

  const filtered = Boolean(stageFilter || debouncedSearch);
  const totalPages =
    !filtered && book.recordCount !== undefined
      ? Math.max(1, Math.ceil(book.recordCount / PAGE_SIZE))
      : null;
  const hasNext =
    result !== undefined &&
    !result.isDone &&
    (totalPages === null || pageIndex + 1 < totalPages);

  const [active, setActive] = useState<Active | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Id<"records">[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const liveRow = active
    ? (rows?.find((row) => row._id === active.row._id) ?? active.row)
    : null;

  const openDialog = (kind: Active["kind"], row: RecordRow) => {
    setActive({ kind, row, opened: Date.now() });
    setDialogOpen(true);
  };
  const askDelete = (ids: Id<"records">[]) => {
    setDeleting(ids);
    setDeleteOpen(true);
  };

  const pageIds = rows?.map((row) => row._id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPage = pageIds.some((id) => selected.has(id));
  const toggle = (id: Id<"records">) =>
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

  const moveSelected = async (stage: string) => {
    if (!stage) return;
    try {
      const { moved } = await moveRecords({
        bookId: book._id,
        recordIds: [...selected],
        stage,
      });
      setSelected(new Set());
      toast.add({
        title: moved === 1 ? `Moved to ${stage}.` : `${moved} moved to ${stage}.`,
        type: "success",
      });
    } catch (error) {
      toast.add({ title: friendlyError(error, "Failed."), type: "error" });
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Input
          className="max-w-xs"
          value={search}
          placeholder="Search by name, phone, reference…"
          onChange={(event) => setSearch(event.target.value)}
        />
        {book.stages.length > 0 ? (
          <SelectField
            className="w-48"
            aria-label="Stage"
            value={stageFilter}
            onValueChange={(next) => setStageFilter(next === "__all" ? "" : next)}
            options={[
              { value: "__all", label: "Every stage" },
              ...book.stages.map((name) => ({ value: name, label: name })),
            ]}
            placeholder="Every stage"
          />
        ) : null}
        <div className="ml-auto">
          <ExportRecordsButton book={book} stage={stageFilter || undefined} />
        </div>
      </div>

      {selected.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          {book.stages.length > 0 ? (
            <SelectField
              size="sm"
              className="w-44"
              aria-label="Move selected to stage"
              value=""
              placeholder="Move to stage…"
              options={book.stages.map((name) => ({ value: name, label: name }))}
              onValueChange={(stage) => void moveSelected(stage)}
            />
          ) : null}
          {isAdmin ? (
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

      {rows === undefined ? (
        <TableSkeleton rows={5} />
      ) : rows.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>
              {filtered
                ? "Nothing matched"
                : `No ${book.pluralName.toLowerCase()} yet`}
            </EmptyTitle>
            <EmptyDescription>
              {filtered
                ? "Try a different search, or clear the stage filter."
                : `They will appear here as your agents file them, and you can add one by hand from the button above.`}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-0">
                <Checkbox
                  aria-label="Select every row on this page"
                  checked={allOnPage}
                  indeterminate={someOnPage && !allOnPage}
                  onCheckedChange={toggleAll}
                />
              </TableHead>
              <TableHead className="w-0">#</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead>About</TableHead>
              {book.fields.slice(0, 2).map((field) => (
                <TableHead
                  key={field.key}
                  className="hidden max-w-48 truncate lg:table-cell"
                  title={field.label}
                >
                  {field.label}
                </TableHead>
              ))}
              {book.stages.length > 0 ? <TableHead>Stage</TableHead> : null}
              <TableHead className="hidden sm:table-cell">Filed</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const details = detailsOf(row);
              return (
                <TableRow
                  key={row._id}
                  data-state={selected.has(row._id) ? "selected" : undefined}
                >
                  <TableCell>
                    <Checkbox
                      aria-label={`Select ${row.reference}`}
                      checked={selected.has(row._id)}
                      onCheckedChange={() => toggle(row._id)}
                    />
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {row.serialNumber ?? "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {row.reference}
                  </TableCell>
                  <TableCell>{personLine(row)}</TableCell>
                  {book.fields.slice(0, 2).map((field) => (
                    <TableCell
                      key={field.key}
                      className="hidden max-w-48 truncate lg:table-cell"
                    >
                      {details[field.key] ?? "—"}
                    </TableCell>
                  ))}
                  {book.stages.length > 0 ? (
                    <TableCell>
                      <RowStage row={row} stages={book.stages} />
                    </TableCell>
                  ) : null}
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">
                    {new Date(row.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {row.threadId ? (
                        <Button
                          size="icon-lg"
                          variant="ghost"
                          aria-label={`Open the conversation for ${row.reference}`}
                          title="Open conversation"
                          nativeButton={false}
                          render={
                            <Link href={`${base}/conversations?c=${row.threadId}`} />
                          }
                        >
                          <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} />
                        </Button>
                      ) : null}
                      {paymentsConnected ? (
                        <PaymentLinkDialog
                          defaults={{
                            amount: details.total ?? "",
                            description: `${book.name} ${row.reference}`,
                            recordReference: row.reference,
                            name: row.person?.name,
                            phone: row.person?.phone,
                            email: row.person?.email,
                          }}
                          trigger={
                            <Button
                              size="icon-lg"
                              variant="ghost"
                              aria-label={`Send a payment link for ${row.reference}`}
                              title="Send payment link"
                            >
                              <HugeiconsIcon icon={RupeeIcon} strokeWidth={2} />
                            </Button>
                          }
                        />
                      ) : null}
                      <RecordMenu
                        row={row}
                        canDelete={isAdmin}
                        onView={() => openDialog("view", row)}
                        onEdit={() => openDialog("edit", row)}
                        onDelete={() => askDelete([row._id])}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {rows && (pageIndex > 0 || hasNext) ? (
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>
            Page {pageIndex + 1}
            {totalPages ? ` of ${totalPages}` : ""}
          </span>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={pageIndex === 0}
              onClick={() => setPageIndex((index) => index - 1)}
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} /> Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!hasNext}
              onClick={() => {
                if (!result) return;
                setCursors((prev) => [
                  ...prev.slice(0, pageIndex + 1),
                  result.continueCursor,
                ]);
                setPageIndex((index) => index + 1);
              }}
            >
              Next <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} />
            </Button>
          </div>
        </div>
      ) : null}

      {active && liveRow && active.kind === "view" ? (
        <ViewRecordDialog
          key={active.opened}
          book={book}
          row={liveRow}
          base={base}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      ) : null}
      {active && liveRow && active.kind === "edit" ? (
        <EditRecordDialog
          key={active.opened}
          book={book}
          row={liveRow}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      ) : null}
      <DeleteRecordsDialog
        book={book}
        ids={deleting}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() =>
          setSelected(
            (prev) => new Set([...prev].filter((id) => !deleting.includes(id)))
          )
        }
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

export default function RecordBookPage({
  params,
}: {
  params: Promise<{ slug: string; bookId: string }>;
}) {
  const { slug, bookId } = use(params);
  const router = useRouter();
  const base = `/w/${slug}`;

  const data = useCachedQuery(api.records.getBook, {
    bookId: bookId as Id<"recordBooks">,
  });
  const updateBook = useMutation(api.records.updateBook);
  const removeBook = useMutation(api.records.removeBook);
  const { isAdmin } = useSession();

  const book = data?.book;

  const [draft, setDraft] = useState<BookDraft | null>(null);
  const [draftFor, setDraftFor] = useState<string | null>(null);

  // Seed the editable draft from the server document, and re-seed if a
  // different record is opened. Adjusting state during render rather than in an
  // effect is the supported pattern: React discards this render pass and
  // immediately re-runs it, so nothing extra is committed.
  if (book && draftFor !== book._id) {
    setDraftFor(book._id);
    setDraft({
      name: book.name,
      pluralName: book.pluralName,
      purpose: book.purpose,
      referencePrefix: book.referencePrefix,
      referenceStyle: book.referenceStyle ?? "random",
      fields: book.fields as CollectedField[],
      stages: book.stages.map((name) => ({ name, from: name })),
      allowLookup: book.allowLookup,
      allowUpdate: book.allowUpdate,
    });
  }

  const tools = book ? recordToolNames(book.handle) : null;

  if (data === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Spinner />
      </div>
    );
  }
  if (!book || !draft || !tools) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
        <p className="text-sm text-muted-foreground">
          That record no longer exists.
        </p>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={`${base}/records`} />}
        >
          Back to records
        </Button>
      </div>
    );
  }

  const save = async (patch: Parameters<typeof updateBook>[0]) => {
    try {
      await updateBook(patch);
      toast.add({ title: "Saved.", type: "success" });
      return true;
    } catch (error) {
      toast.add({
        title: friendlyError(error, "Could not save."),
        type: "error",
      });
      return false;
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6">
      <header className="flex flex-col gap-3">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 self-start"
          nativeButton={false}
          render={<Link href={`${base}/records`} />}
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} strokeWidth={2} /> Records
        </Button>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">
              {book.pluralName}
            </h1>
            <Purpose text={book.purpose || `Records of type “${book.name}”.`} />
          </div>

          <div className="flex items-center gap-3">
            {/* The one switch that decides whether any of this is live. A draft
                book is handed to no agent however many are toggled on for it. */}
            <div className="flex items-center gap-2">
              <Switch
                checked={book.status === "active"}
                aria-label="Collecting"
                onCheckedChange={(checked) =>
                  void save({
                    bookId: book._id,
                    status: checked ? "active" : "draft",
                  })
                }
              />
              <span className="text-sm">
                {book.status === "active" ? "Collecting" : "Paused"}
              </span>
            </div>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`${base}/marketing/campaigns/new?book=${book._id}`} />}
            >
              <HugeiconsIcon icon={Megaphone01Icon} strokeWidth={2} /> Send a campaign
            </Button>
            <ImportRecordsDialog book={book} />
            <AddRecordDialog book={book} />
          </div>
        </div>

        {book.formSource ? (
          <div className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
            {book.status === "active"
              ? "Every submission of its Magic Forms form is filed here as it comes in."
              : "Paused — submissions of its Magic Forms form are not filed while it is."}{" "}
            <Link
              href={`${base}/integrations`}
              className="font-medium text-foreground underline underline-offset-2"
            >
              Manage in Integrations
            </Link>
          </div>
        ) : null}
        {data.filedBy.length === 0 &&
        book.status === "active" &&
        !book.formSource ? (
          <div className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
            No agent files into this yet, so nothing will be collected. Switch
            it on under <strong>Knowledge &amp; tools</strong> on the{" "}
            <Link
              href={`${base}/agents`}
              className="font-medium text-foreground underline underline-offset-2"
            >
              agent
            </Link>{" "}
            that should be taking these details.
          </div>
        ) : data.filedBy.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            Filed by
            {data.filedBy.map((agent) => (
              <Badge key={agent._id} variant="outline">
                {agent.botName}
                {agent.status !== "active" ? ` (${agent.status})` : ""}
              </Badge>
            ))}
          </div>
        ) : null}
      </header>

      <Separator />

      <Tabs defaultValue="filed">
        <TabsList>
          <TabsTrigger value="filed">
            Filed
            {book.recordCount !== undefined ? (
              <Badge variant="secondary">{book.recordCount}</Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="setup">What to collect</TabsTrigger>
          <TabsTrigger value="receive">
            <HugeiconsIcon icon={Download04Icon} strokeWidth={2} className="size-4" /> Receive from elsewhere
          </TabsTrigger>
          <TabsTrigger value="webhooks">
            <HugeiconsIcon icon={Radio02Icon} strokeWidth={2} className="size-4" /> Send elsewhere
          </TabsTrigger>
        </TabsList>

        <TabsContent value="receive" className="flex flex-col gap-4">
          <InboundWebhookCard book={book} />
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        <TabsContent value="filed" className="flex flex-col gap-4">
          <FiledRecords book={book} base={base} isAdmin={isAdmin} />
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        <TabsContent value="setup" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>What this is</CardTitle>
              <CardDescription>
                The name and the purpose are read by the model — they are what
                decide when it reaches for the tool.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="b-name">Name</Label>
                  <Input
                    id="b-name"
                    value={draft.name}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="b-plural">Plural</Label>
                  <Input
                    id="b-plural"
                    value={draft.pluralName}
                    onChange={(event) =>
                      setDraft({ ...draft, pluralName: event.target.value })
                    }
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="b-prefix">Reference prefix</Label>
                  <Input
                    id="b-prefix"
                    className="font-mono"
                    value={draft.referencePrefix}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        referencePrefix: event.target.value.toUpperCase(),
                      })
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    {draft.referenceStyle === "serial"
                      ? "References read 1, 2, 3…"
                      : `References read ${draft.referencePrefix || "REC"}-H4K82Q.`}
                  </p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="b-ref-style">Reference type</Label>
                  <SelectField
                    id="b-ref-style"
                    value={draft.referenceStyle}
                    onValueChange={(next) =>
                      setDraft({
                        ...draft,
                        referenceStyle: next === "serial" ? "serial" : "random",
                      })
                    }
                    options={[
                      { value: "random", label: "Random code" },
                      { value: "serial", label: "Serial number" },
                    ]}
                  />
                  <p className="text-xs text-muted-foreground">
                    Applies to records filed from now on.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="b-purpose">
                  When should an agent file one?
                </Label>
                <Textarea
                  id="b-purpose"
                  rows={2}
                  value={draft.purpose}
                  onChange={(event) =>
                    setDraft({ ...draft, purpose: event.target.value })
                  }
                />
              </div>

              <div className="rounded-md border border-border bg-muted/40 p-3">
                <p className="text-sm font-medium">
                  What your agents get called
                </p>
                <ul className="mt-1 flex flex-col gap-0.5 text-sm text-muted-foreground">
                  <li>
                    <code>{tools.file}</code> — records a new one
                  </li>
                  {draft.allowLookup ? (
                    <li>
                      <code>{tools.find}</code> — finds an existing one
                    </li>
                  ) : null}
                  {draft.allowUpdate ? (
                    <li>
                      <code>{tools.update}</code> — changes one
                    </li>
                  ) : null}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  These names are fixed once the record is created, so renaming
                  it above will not break an agent whose job description
                  mentions them.
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <label className="flex items-center justify-between gap-3 rounded-md border border-border p-2">
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">
                      Agents can look these up
                    </span>
                    <span className="text-xs text-muted-foreground">
                      So a customer can ask “when is my appointment?” and get an
                      answer instead of a second booking.
                    </span>
                  </span>
                  <Switch
                    checked={draft.allowLookup}
                    onCheckedChange={(checked) =>
                      setDraft({ ...draft, allowLookup: checked })
                    }
                  />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-md border border-border p-2">
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">
                      Agents can change these
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Rescheduling and cancelling. Off means every change goes
                      through your team.
                    </span>
                  </span>
                  <Switch
                    checked={draft.allowUpdate}
                    onCheckedChange={(checked) =>
                      setDraft({ ...draft, allowUpdate: checked })
                    }
                  />
                </label>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-5 pt-6">
              <FieldListEditor
                label="Details to collect"
                description={
                  <>
                    Every required one has to be answered before{" "}
                    <code>{tools.file}</code> will save anything — the agent is
                    told to go back and ask rather than invent.
                  </>
                }
                addLabel="Add detail"
                labelPlaceholder="Label"
                examplePlaceholder="Example answer — helps the agent phrase the question"
                value={draft.fields}
                onChange={(next) => setDraft({ ...draft, fields: next })}
              />

              <Separator />

              <StageListEditor
                value={draft.stages}
                onChange={(next) => setDraft({ ...draft, stages: next })}
              />
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {isAdmin ? (
              <AlertDialog>
                <AlertDialogTrigger
                  render={
                    <Button variant="ghost" className="text-destructive">
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} /> Delete this record type
                    </Button>
                  }
                />
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      Delete {book.pluralName.toLowerCase()}?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      Every {book.name.toLowerCase()} filed so far goes with it,
                      along with its destinations and delivery history. Agents
                      lose the <code>{tools.file}</code> tool. This cannot be
                      undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={async () => {
                        try {
                          await removeBook({ bookId: book._id });
                          toast.add({ title: "Deleted.", type: "success" });
                          router.push(`${base}/records`);
                        } catch (error) {
                          toast.add({
                            title: friendlyError(error, "Failed."),
                            type: "error",
                          });
                        }
                      }}
                    >
                      Delete everything
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <span />
            )}

            <Button
              size="lg"
              onClick={async () => {
                const stages = draft.stages
                  .map((stage) => ({ ...stage, name: stage.name.trim() }))
                  .filter((stage) => stage.name);
                const saved = await save({
                  bookId: book._id,
                  name: draft.name,
                  pluralName: draft.pluralName,
                  purpose: draft.purpose,
                  referencePrefix: draft.referencePrefix,
                  referenceStyle: draft.referenceStyle,
                  fields: draft.fields.filter((field) => field.key.trim()),
                  stages: stages.map((stage) => stage.name),
                  stageRenames: stages
                    .filter((stage) => stage.from && stage.from !== stage.name)
                    .map((stage) => ({ from: stage.from!, to: stage.name })),
                  allowLookup: draft.allowLookup,
                  allowUpdate: draft.allowUpdate,
                });
                if (saved) {
                  setDraft({
                    ...draft,
                    stages: stages.map((stage) => ({ name: stage.name, from: stage.name })),
                  });
                }
              }}
            >
              Save changes
            </Button>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        <TabsContent value="webhooks">
          <WebhooksTab book={book} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
