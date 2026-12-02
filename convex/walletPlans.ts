import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, mutation } from "./functions";
import { billingTermsFor, ensureAccount } from "./lib/account";
import { formatMoney } from "./lib/billing";
import { PLATFORM_LOCALE, addMonth, planLine, type AgentCounts } from "./lib/plans";
import { rechargeFor, spendWallet, walletFor } from "./lib/wallet";
import { agentCounts } from "./schema/billing";
import { checkoutTerms } from "./subscriptions";

const RETRY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_PAGE = 100;
const ENDED = new Set(["cancelled", "completed", "expired"]);
const RENEWABLE = new Set(["authenticated", "active", "pending", "halted"]);

const money = (micros: number, currency: string) =>
  formatMoney(micros, currency, PLATFORM_LOCALE);

async function describe(ctx: MutationCtx, row: Doc<"billingSubscriptions">) {
  const plan = await ctx.db.get("billingPlans", row.planId);
  return planLine(plan?.name ?? "Platform", row.extraAgents, row.agents);
}

async function chargeMonth(
  ctx: MutationCtx,
  row: Doc<"billingSubscriptions">,
  from: number
): Promise<void> {
  const now = Date.now();
  const periodEnd = addMonth(from);
  const description = await describe(ctx, row);
  const paymentId = await ctx.db.insert("billingPayments", {
    workspaceId: row.workspaceId,
    purpose: "subscription",
    status: "paid",
    description,
    currency: row.currency,
    subtotalMicros: row.subtotalMicros,
    gstMicros: 0,
    totalMicros: row.subtotalMicros,
    subscriptionId: row._id,
    periodStart: from,
    periodEnd,
    method: "wallet",
    paidAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.patch("billingSubscriptions", row._id, {
    status: "active",
    currentStart: from,
    currentEnd: periodEnd,
    chargeAt: periodEnd,
    renewAt: periodEnd,
    paidCount: (row.paidCount ?? 0) + 1,
    updatedAt: now,
  });
  await spendWallet(ctx, {
    workspaceId: row.workspaceId,
    amountMicros: row.subtotalMicros,
    paymentId,
    note: description,
  });
}

export async function endSubscription(
  ctx: MutationCtx,
  row: Doc<"billingSubscriptions">
): Promise<void> {
  if (ENDED.has(row.status)) return;
  if (row.source === "wallet") {
    await ctx.db.patch("billingSubscriptions", row._id, {
      status: "cancelled",
      renewAt: undefined,
      updatedAt: Date.now(),
    });
    return;
  }
  if (row.razorpaySubscriptionId) {
    await ctx.scheduler.runAfter(0, internal.razorpay.cancelRemote, {
      razorpaySubscriptionId: row.razorpaySubscriptionId,
    });
  }
}

async function renewOne(
  ctx: MutationCtx,
  row: Doc<"billingSubscriptions">,
  force: boolean
): Promise<void> {
  const now = Date.now();
  const stop = (status?: string) =>
    ctx.db.patch("billingSubscriptions", row._id, {
      ...(status ? { status } : {}),
      renewAt: undefined,
      updatedAt: now,
    });

  if (row.source !== "wallet" || !RENEWABLE.has(row.status)) return await stop();
  const account = await ensureAccount(ctx, row.workspaceId);
  if (account.subscriptionId !== row._id || row.cancelAtCycleEnd) {
    return await stop("cancelled");
  }
  const due = row.status === "pending" || row.status === "halted";
  if (!force && !due && (row.renewAt ?? Infinity) > now) return;

  const dueFrom = row.currentEnd ?? row.startAt ?? now;
  const graceDays = (await billingTermsFor(ctx, row.workspaceId))?.settings.graceDays ?? 0;
  const lockAt = dueFrom + graceDays * DAY_MS;
  const from = now < lockAt && addMonth(dueFrom) > now ? dueFrom : now;

  const wallet = await walletFor(ctx, row.workspaceId);
  const balance =
    wallet && wallet.currency === row.currency ? wallet.balanceMicros : 0;
  if (balance >= row.subtotalMicros) {
    await chargeMonth(ctx, row, from);
    return;
  }

  const recharging = await rechargeFor(
    ctx,
    row.workspaceId,
    row.subtotalMicros - balance
  );
  const name = await describe(ctx, row);

  if (now >= lockAt) {
    await stop("halted");
    if (row.status !== "halted") {
      await ctx.scheduler.runAfter(0, internal.push.notify, {
        workspaceId: row.workspaceId,
        event: "subscription_payment_failed",
        data: {
          message: `Your ${name} plan could not renew from the wallet and has stopped. Top up on the Billing page to start it again.`,
        },
      });
    }
    return;
  }

  await ctx.db.patch("billingSubscriptions", row._id, {
    status: "pending",
    renewAt: now + RETRY_MS,
    updatedAt: now,
  });
  if (row.status !== "pending") {
    await ctx.scheduler.runAfter(0, internal.push.notify, {
      workspaceId: row.workspaceId,
      event: "subscription_payment_failed",
      data: {
        message: `Your ${name} plan renews at ${money(row.subtotalMicros, row.currency)}, and the wallet holds ${money(balance, row.currency)}. ${recharging ? "An auto-recharge is on its way." : "Top up on the Billing page to keep it."}`,
      },
    });
  }
}

/**
 * Puts the account on a plan paid from the wallet. With `waitForTopUp`, a
 * wallet too short to pay a month due now does not refuse it: the plan is
 * made, and the renewal sweep holds it for a top-up through the grace period.
 */
export async function startWalletPlan(
  ctx: MutationCtx,
  args: {
    workspaceId: Id<"workspaces">;
    planId: Id<"billingPlans">;
    extraAgents: number;
    agents?: AgentCounts;
    waitForTopUp?: boolean;
  }
): Promise<{ startAt: number | null }> {
  const now = Date.now();
  const { waitForTopUp, ...checkout } = args;
  const terms = await checkoutTerms(ctx, { ...checkout, now, source: "wallet" });
  const { quote, settings } = terms;
  const startAt = terms.startAt ?? now;

  const wallet = await walletFor(ctx, args.workspaceId);
  const balance = wallet?.balanceMicros ?? 0;
  const short = terms.startAt === null && balance < quote.subtotalMicros;
  if (short && !waitForTopUp) {
    throw new ConvexError(
      `The wallet holds ${money(balance, settings.currency)}, and the plan takes ${money(quote.subtotalMicros, settings.currency)} a month. Top up first.`
    );
  }

  if (terms.current) await endSubscription(ctx, terms.current);
  if (terms.pending) {
    await ctx.db.patch("billingSubscriptions", terms.pending._id, {
      status: "cancelled",
      updatedAt: now,
    });
    await endSubscription(ctx, terms.pending);
  }

  const subscriptionId = await ctx.db.insert("billingSubscriptions", {
    workspaceId: args.workspaceId,
    source: "wallet",
    planId: terms.plan._id,
    extraAgents: terms.extraAgents,
    agents: terms.agents ?? undefined,
    subtotalMicros: quote.subtotalMicros,
    gstMicros: 0,
    totalMicros: quote.subtotalMicros,
    currency: settings.currency,
    status: "authenticated",
    startAt,
    chargeAt: startAt,
    renewAt: startAt,
    paidCount: 0,
    replacesId: terms.live?._id,
    createdAt: now,
    updatedAt: now,
  });
  const account = await ensureAccount(ctx, args.workspaceId);
  await ctx.db.patch("billingAccounts", account._id, {
    subscriptionId,
    pendingSubscriptionId: undefined,
    planId: terms.plan._id,
    extraAgents: terms.extraAgents,
    agents: terms.agents ?? undefined,
    mode: "wallet",
    updatedAt: now,
  });

  if (terms.startAt === null) {
    const row = await ctx.db.get("billingSubscriptions", subscriptionId);
    if (row && short) await renewOne(ctx, row, true);
    else if (row) await chargeMonth(ctx, row, now);
  }
  return { startAt: terms.startAt };
}

export const start = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    planId: v.id("billingPlans"),
    extraAgents: v.number(),
    agents: v.optional(agentCounts),
  },
  handler: async (ctx, args) => await startWalletPlan(ctx, args),
});

export const cancel = internalMutation({
  args: {
    subscriptionId: v.id("billingSubscriptions"),
    immediately: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("billingSubscriptions", args.subscriptionId);
    if (!row || row.source !== "wallet") {
      throw new ConvexError("There is no wallet plan to cancel.");
    }
    const atCycleEnd =
      !args.immediately && (row.paidCount ?? 0) > 0 && row.status === "active";
    await ctx.db.patch(
      "billingSubscriptions",
      row._id,
      atCycleEnd
        ? { cancelAtCycleEnd: true, updatedAt: Date.now() }
        : { status: "cancelled", renewAt: undefined, updatedAt: Date.now() }
    );
    return { atCycleEnd };
  },
});

export const renew = internalMutation({
  args: { subscriptionId: v.id("billingSubscriptions") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("billingSubscriptions", args.subscriptionId);
    if (row) await renewOne(ctx, row, false);
    return null;
  },
});

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const due = await ctx.db
      .query("billingSubscriptions")
      .withIndex("by_renewAt", (q) => q.gt("renewAt", 0).lte("renewAt", Date.now()))
      .take(SWEEP_PAGE);
    for (const row of due) await renewOne(ctx, row, true);
    if (due.length === SWEEP_PAGE) {
      await ctx.scheduler.runAfter(0, internal.walletPlans.sweep, {});
    }
    return null;
  },
});
