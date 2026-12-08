"use client";

import { useCallback, useMemo } from "react";
import { useSession } from "@/components/use-session";
import { useOptionalWorkspace } from "@/components/workspace-provider";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AREAS,
  FULL_ACCESS,
  TAB_OF_AREA,
  type Access,
  type WorkspaceArea,
} from "@/convex/lib/access";

/**
 * What the signed-in person may see and change in the workspace. Everyone but
 * a human agent with a role has it all. The server enforces the same rules;
 * this only keeps the screen from offering what would be refused.
 *
 * Billing tabs the platform team hides from the workspace count as closed.
 * Pass the workspace where it is not yet in context: its own layout.
 */
export function useAccess(workspaceId?: Id<"workspaces">) {
  const { me } = useSession();
  const id = useOptionalWorkspace()?._id ?? workspaceId;
  const tabs = useCachedQuery(api.subscriptions.tabs, id ? { workspaceId: id } : "skip");
  const role: Access = me?.role === "member" ? me.access : FULL_ACCESS;
  const hidden = id === undefined ? [] : tabs?.hidden;
  const access = useMemo<Access>(() => {
    if (hidden && hidden.length === 0) return role;
    const areas = { ...role.areas };
    for (const area of AREAS) {
      const tab = TAB_OF_AREA[area];
      if (tab && (!hidden || hidden.includes(tab))) areas[area] = "none";
    }
    return { ...role, areas };
  }, [role, hidden]);
  const canView = useCallback(
    (area: WorkspaceArea) => access.areas[area] !== "none",
    [access]
  );
  const canEdit = useCallback(
    (area: WorkspaceArea) => access.areas[area] === "edit",
    [access]
  );
  return {
    access,
    loading: me === undefined || (id !== undefined && tabs === undefined),
    /** The owner's account, the company login or the platform team: roles are theirs to manage. */
    isOwner: Boolean(me) && me?.role !== "member",
    canView,
    canEdit,
    /** Where to land when the dashboard itself is hidden. */
    firstArea: AREAS.find((area) => access.areas[area] !== "none") ?? null,
  };
}

const BUILD = ["agent-config", "agents", "channels", "company", "flows", "knowledge", "products", "tools"];
const LEADS = ["leads", "contacts", "orders", "payments"];

/** The area a page under /w/<slug> belongs to, or null for pages every login keeps. */
export function areaOfPath(rest: string): WorkspaceArea | null {
  const [first = "", second] = rest.replace(/^\/+/, "").split("/");
  if (first === "") return "dashboard";
  if (first === "records") return second ? "leads" : "build";
  if (BUILD.includes(first)) return "build";
  if (LEADS.includes(first)) return "leads";
  if (first === "conversations") return "inbox";
  if (
    first === "genie" ||
    first === "team" ||
    first === "marketing" ||
    first === "social" ||
    first === "notifications" ||
    first === "integrations"
  ) {
    return first;
  }
  return null;
}

/** The page each area opens on, for landing somewhere a role allows. */
export const AREA_HOME: Record<WorkspaceArea, string> = {
  dashboard: "",
  genie: "/genie",
  team: "/team",
  build: "/agents",
  inbox: "/conversations",
  leads: "/leads",
  marketing: "/marketing",
  social: "/social",
  notifications: "/notifications",
  integrations: "/integrations",
  billing_plan: "/billing?tab=plan",
  billing_wallet: "/billing?tab=wallet",
  billing_usage: "/billing?tab=usage",
};
