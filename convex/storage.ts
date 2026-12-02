import { v, type Infer } from "convex/values";
import { internalAction, query } from "./_generated/server";
import { internalMutation } from "./functions";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { requireWorkspace } from "./lib/auth";
import { r2 } from "./lib/files";
import {
  MEDIA_KINDS,
  STORAGE_CAP_BYTES,
  measuredFile,
  r2File,
  recordFiles,
} from "./lib/storage";

const BACKFILL_BATCH = 200;
const CATALOGUE_BATCH = 50;

export const record = internalMutation({
  args: { files: v.array(measuredFile) },
  handler: async (ctx, args) => {
    await recordFiles(ctx, args.files);
  },
});

export const measure = internalAction({
  args: { files: v.array(r2File) },
  handler: async (ctx, args) => {
    const measured: Infer<typeof measuredFile>[] = [];
    for (const file of args.files) {
      try {
        await r2.syncMetadata(ctx, file.key);
        const meta = await r2.getMetadata(ctx, file.key);
        if (meta?.size === undefined) continue;
        measured.push({ ...file, contentType: meta.contentType, bytes: meta.size });
      } catch (error) {
        console.error(
          "[storage] measure failed",
          file.key,
          error instanceof Error ? error.message : String(error)
        );
      }
    }
    if (measured.length) await ctx.runMutation(internal.storage.record, { files: measured });
  },
});

export const usage = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const rows = await ctx.db
      .query("storageUsage")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .take(MEDIA_KINDS.length);
    return {
      capBytes: STORAGE_CAP_BYTES,
      kinds: MEDIA_KINDS.map((kind) => {
        const row = rows.find((r) => r.kind === kind);
        return { kind, bytes: row?.bytes ?? 0, files: row?.files ?? 0 };
      }),
    };
  },
});

function r2KeyOf(link: unknown): string | null {
  const base = process.env.R2_PUBLIC_URL?.replace(/\/+$/, "");
  if (!base || typeof link !== "string" || !link.startsWith(`${base}/`)) return null;
  return link.slice(base.length + 1);
}

function payloadKeyOf(payload: string): string | null {
  try {
    const parsed = JSON.parse(payload) as { kind?: string; source?: { link?: unknown } };
    return parsed.kind === "media" ? r2KeyOf(parsed.source?.link) : null;
  } catch {
    return null;
  }
}

function chatKeysOf(message: Doc<"messages">): string[] {
  const keys = [
    message.audioKey,
    message.referral?.imageKey,
    message.payload ? payloadKeyOf(message.payload) : null,
  ];
  return keys.filter(
    (key): key is string =>
      !!key &&
      (key.startsWith(`inbox/${message.workspaceId}/`) ||
        key.startsWith(`speech/${message.workspaceId}/`))
  );
}

export const backfill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("messages")
      .paginate({ numItems: BACKFILL_BATCH, cursor: args.cursor ?? null });
    const files: { workspaceId: Id<"workspaces">; key: string }[] = [];
    for (const message of page.page) {
      for (const key of chatKeysOf(message)) files.push({ workspaceId: message.workspaceId, key });
    }
    if (files.length) await ctx.scheduler.runAfter(0, internal.storage.measure, { files });
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.storage.backfill, { cursor: page.continueCursor });
    }
    return { messages: page.page.length, files: files.length, done: page.isDone };
  },
});

export const backfillCatalogue = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("products")
      .paginate({ numItems: CATALOGUE_BATCH, cursor: args.cursor ?? null });
    const remote: Infer<typeof r2File>[] = [];
    const local: Infer<typeof measuredFile>[] = [];
    for (const product of page.page) {
      const workspaceId = product.workspaceId;
      for (const image of product.images ?? []) {
        if (image.fileKey) remote.push({ workspaceId, key: image.fileKey, kind: "catalogue" });
        if (image.storageId) {
          const meta = await ctx.db.system.get("_storage", image.storageId);
          if (meta) local.push({ workspaceId, key: image.storageId, bytes: meta.size, kind: "catalogue" });
        }
      }
      for (const file of product.files ?? []) {
        remote.push({ workspaceId, key: file.fileKey, kind: "catalogue" });
      }
    }
    await recordFiles(ctx, local);
    if (remote.length) await ctx.scheduler.runAfter(0, internal.storage.measure, { files: remote });
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.storage.backfillCatalogue, { cursor: page.continueCursor });
    }
    return { products: page.page.length, files: remote.length + local.length, done: page.isDone };
  },
});
