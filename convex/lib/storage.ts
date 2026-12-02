import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { mediaKind } from "../schema/validators";

export const STORAGE_CAP_BYTES = 1024 ** 3;

export const MEDIA_KINDS = ["images", "videos", "documents", "voice", "catalogue"] as const;

export type MediaKind = Infer<typeof mediaKind>;

export function mediaKindOf(contentType: string | undefined): MediaKind {
  const type = (contentType ?? "").toLowerCase();
  if (type.startsWith("image/")) return "images";
  if (type.startsWith("video/")) return "videos";
  if (type.startsWith("audio/")) return "voice";
  return "documents";
}

export const measuredFile = v.object({
  workspaceId: v.id("workspaces"),
  key: v.string(),
  contentType: v.optional(v.string()),
  bytes: v.number(),
  kind: v.optional(mediaKind),
});

export const r2File = v.object({
  workspaceId: v.id("workspaces"),
  key: v.string(),
  kind: v.optional(mediaKind),
});

type MeasuredFile = Infer<typeof measuredFile>;

async function bumpUsage(
  ctx: MutationCtx,
  workspaceId: MeasuredFile["workspaceId"],
  kind: MediaKind,
  bytes: number,
  files: number
) {
  const usage = await ctx.db
    .query("storageUsage")
    .withIndex("by_workspace_and_kind", (q) => q.eq("workspaceId", workspaceId).eq("kind", kind))
    .unique();
  if (usage) {
    await ctx.db.patch(usage._id, {
      bytes: Math.max(0, usage.bytes + bytes),
      files: Math.max(0, usage.files + files),
    });
  } else if (files > 0) {
    await ctx.db.insert("storageUsage", { workspaceId, kind, bytes, files });
  }
}

export async function recordFiles(ctx: MutationCtx, files: MeasuredFile[]): Promise<void> {
  for (const file of files) {
    const seen = await ctx.db
      .query("mediaFiles")
      .withIndex("by_key", (q) => q.eq("key", file.key))
      .first();
    if (seen) continue;
    const kind = file.kind ?? mediaKindOf(file.contentType);
    await ctx.db.insert("mediaFiles", {
      workspaceId: file.workspaceId,
      key: file.key,
      kind,
      bytes: file.bytes,
    });
    await bumpUsage(ctx, file.workspaceId, kind, file.bytes, 1);
  }
}

export async function forgetFile(ctx: MutationCtx, key: string): Promise<void> {
  const row = await ctx.db
    .query("mediaFiles")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
  if (!row) return;
  await ctx.db.delete(row._id);
  await bumpUsage(ctx, row.workspaceId, row.kind, -row.bytes, -1);
}

export async function recordMedia(
  ctx: Pick<ActionCtx, "runMutation">,
  file: MeasuredFile
): Promise<void> {
  try {
    await ctx.runMutation(internal.storage.record, { files: [file] });
  } catch (error) {
    console.error("[storage] record failed", error instanceof Error ? error.message : String(error));
  }
}

export async function measureLater(
  ctx: Pick<ActionCtx, "scheduler">,
  files: Infer<typeof r2File>[]
): Promise<void> {
  if (!files.length) return;
  try {
    await ctx.scheduler.runAfter(0, internal.storage.measure, { files });
  } catch (error) {
    console.error("[storage] schedule failed", error instanceof Error ? error.message : String(error));
  }
}
