import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import type { mediaKind } from "../schema/validators";

export const STORAGE_CAP_BYTES = 5 * 1024 ** 3;

export const MEDIA_KINDS = ["images", "videos", "documents", "voice"] as const;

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
});

export const r2File = v.object({ workspaceId: v.id("workspaces"), key: v.string() });

export async function recordMedia(
  ctx: Pick<ActionCtx, "runMutation">,
  file: Infer<typeof measuredFile>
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
