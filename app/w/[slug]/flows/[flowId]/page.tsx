"use client";

import { use } from "react";
import type { Id } from "@/convex/_generated/dataModel";
import { FlowBuilder } from "@/components/flows/flow-builder";

export default function FlowPage({
  params,
}: {
  params: Promise<{ slug: string; flowId: string }>;
}) {
  const { flowId } = use(params);
  return <FlowBuilder flowId={flowId as Id<"flows">} />;
}
