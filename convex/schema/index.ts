import { defineSchema } from "convex/server";
import { authTables } from "./auth";
import { workspacesTables } from "./workspaces";
import { agentsTables } from "./agents";
import { conversationsTables } from "./conversations";
import { recordsTables } from "./records";
import { integrationsTables } from "./integrations";
import { billingTables } from "./billing";
import { marketingTables } from "./marketing";
import { notificationsTables } from "./notifications";
import { instagramTables } from "./instagram";
import { paymentsTables } from "./payments";
import { platformTables } from "./platform";
import { supportTables } from "./support";
import { genieTables } from "./genie";
import { flowsTables } from "./flows";

export * from "./validators";
export * from "./instagram";
export * from "./support";

export default defineSchema({
  ...authTables,
  ...workspacesTables,
  ...agentsTables,
  ...conversationsTables,
  ...recordsTables,
  ...integrationsTables,
  ...billingTables,
  ...marketingTables,
  ...notificationsTables,
  ...instagramTables,
  ...paymentsTables,
  ...platformTables,
  ...supportTables,
  ...genieTables,
  ...flowsTables,
});
