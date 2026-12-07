import { v, type Infer } from "convex/values";
import { internalAction, query } from "./_generated/server";
import { internalMutation } from "./functions";
import { internal } from "./_generated/api";
import { requireWorkspace } from "./lib/auth";
import { r2 } from "./lib/files";
import {
  MEDIA_KINDS,
  STORAGE_CAP_BYTES,
  measuredFile,
  r2File,
  recordFiles,
} from "./lib/storage";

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
