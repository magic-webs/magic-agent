// The platform fee, from the account's side: which plan a workspace is on,
// how many extra agents it pays for, whether its dashboard is open, and what
// an administrator has arranged for it.
//
// Talking to Razorpay happens in convex/razorpay.ts, which calls the internal
// functions at the bottom of this file; what Razorpay reports back is applied
// in convex/razorpayEvents.ts.

import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import {
  internalQuery,
  query,
  type QueryCtx,
} from "./_generated/server";
import { internalMutation, mutation } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import {
  covers,
  hasScope,
  isFullAdmin,
  requireScope,
  requireScopedWorkspace,
  requireArea,
  requireWorkspace,
  hiddenBillingTabs,
  accessOf as roleAccessOf,
} from "./lib/auth";
import { allows } from "./lib/access";
import {
  accountFor,
  allPlans,
  billingContact,
  billingSettings,
  ensureAccount,
  liveSubscription,
  standingOf,
  billingTermsFor,
  deskBlock,
} from "./lib/account";
import { MICROS, formatMoney, toMicros } from "./lib/billing";
import { logoSrcFor } from "./lib/branding";
import { razorpayConfig } from "./lib/razorpay";
import {
  MAX_EXTRA_AGENTS,
  accessOf,
  isLiveStatus,
  isValidGstin,
  nextStartAt,
  PLATFORM_LOCALE,
  quote,
  toPaise,
  type Quote,
  allCurrencyTerms,
  planCurrency,
  hasRoomFor,
  isPerAgent,
  roundToPaise,
  type AgentCounts,
} from "./lib/plans";
import { walletFor } from "./lib/wallet";
import { startWalletPlan } from "./walletPlans";
import { agentCounts } from "./schema/billing";
import { billingTab, planPayment } from "./schema/validators";

const LIVE = new Set(["authenticated", "active"]);
/** Statuses in which Razorpay may still take a payment. */
const CHARGEABLE = new Set(["authenticated", "active", "pending", "halted"]);

function subscriptionView(row: Doc<"billingSubscriptions"> | null) {
  if (!row) return null;
  return {
    _id: row._id,
    source: row.source ?? ("razorpay" as const),
    status: row.status,
    planId: row.planId,
    extraAgents: row.extraAgents,
    agents: row.agents ?? null,
    subtotalMicros: row.subtotalMicros,
    gstMicros: row.gstMicros,
    totalMicros: row.totalMicros,
    currency: row.currency,
    startAt: row.startAt ?? null,
    currentStart: row.currentStart ?? null,
    currentEnd: row.currentEnd ?? null,
    chargeAt: row.chargeAt ?? null,
    paidCount: row.paidCount ?? 0,
    cancelAtCycleEnd: row.cancelAtCycleEnd ?? false,
    createdAt: row.createdAt,
  };
}

function checkedAgents(agents: AgentCounts): AgentCounts {
  for (const value of [agents.ai, agents.human]) {
    if (!Number.isInteger(value) || value < 0 || value > MAX_EXTRA_AGENTS) {
      throw new ConvexError(
        `Agents must be a whole number from 0 to ${MAX_EXTRA_AGENTS}.`
      );
    }
  }
  return { ai: agents.ai, human: agents.human };
}

const sameAgents = (
  left: AgentCounts | undefined | null,
  right: AgentCounts | undefined | null
) => (left?.ai ?? 0) === (right?.ai ?? 0) && (left?.human ?? 0) === (right?.human ?? 0);

function pricingOf(settings: Doc<"billingSettings">) {
  return {
    currency: settings.currency,
    gstPercent: settings.gstPercent,
    extraAgentListMicros: settings.extraAgentListMicros,
    extraAgentPriceMicros: settings.extraAgentPriceMicros,
    minTopUpMicros: settings.minTopUpMicros,
    trialDays: settings.trialDays,
    graceDays: settings.graceDays,
  };
}

// ---------------------------------------------------------------------------
// The workspace's own view
// ---------------------------------------------------------------------------

/**
 * Just enough for the shell: whether to lock the dashboard, and whether to
 * show a banner above it. On every page, so it reads no seats and no plans.
 */
export const access = query({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    const workspace = await ctx.db.get("workspaces", args.workspaceId);
    if (!workspace) return null;
    const settings = (await billingTermsFor(ctx, args.workspaceId))?.settings;
    if (!settings) return null;
    const account = await accountFor(ctx, args.workspaceId);
    const subscription = await liveSubscription(ctx, account);
    const wallet = await walletFor(ctx, args.workspaceId);
    const threshold =
      account?.lowBalanceThresholdMicros ?? settings.defaultThresholdMicros;
    return {
      access: accessOf({
        settings,
        account,
        subscription,
        workspaceCreatedAt: workspace.createdAt,
        now: args.now,
      }),
      currency: settings.currency,
      balanceMicros: wallet?.balanceMicros ?? 0,
      lowBalance: (wallet?.balanceMicros ?? 0) < threshold,
      rechargeInFlight: account?.rechargeInFlight !== undefined,
    };
  },
});

/** The billing tabs this workspace's people see. */
export const tabs = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const principal = await requireWorkspace(ctx, args.workspaceId);
    const account = await accountFor(ctx, args.workspaceId);
    return {
      hidden: await hiddenBillingTabs(ctx, principal, args.workspaceId),
      hiddenFromCustomer: account?.hiddenBillingTabs ?? [],
    };
  },
});

/** The Plan tab: where the account stands, and everything the picker needs. */
export const overview = query({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "billing_plan");
    const workspace = await ctx.db.get("workspaces", args.workspaceId);
    if (!workspace) throw new ConvexError("Workspace not found");

    const standing = await standingOf(ctx, workspace, args.now);
    const { settings, account, plan, subscription } = standing;
    if (!settings) {
      return { enabled: false as const, isOwner: allows(roleAccessOf(principal), "billing_plan", "edit") };
    }

    const pending = account?.pendingSubscriptionId
      ? await ctx.db.get("billingSubscriptions", account.pendingSubscriptionId)
      : null;
    const plans = await allPlans(ctx);
    const config = razorpayConfig();
    const wallet = await walletFor(ctx, args.workspaceId);

    const pricing = {
      discountPercent: account?.discountPercent,
      discountFixedMicros: account?.discountFixedMicros,
      extraAgentPriceMicros: account?.extraAgentPriceMicros,
    };
    const extraAgents = account?.extraAgents ?? 0;
    const contact = billingContact(account, workspace);

    return {
      enabled: true as const,
      isOwner: allows(roleAccessOf(principal), "billing_plan", "edit"),
      isAdmin: isFullAdmin(principal),
      razorpayKeyId: config?.keyId ?? null,
      pricing: pricingOf(settings),
      access: standing.access,
      plan,
      // On sale, plus whatever this account is on even if it is now hidden.
      plans: plans.filter(
        (row) =>
          (row.status === "active" &&
            planCurrency(row) === settings.currency) ||
          row._id === plan?._id
      ),
      account: {
        mode: account?.mode ?? ("trial" as const),
        extraAgents,
        agents: account?.agents ?? null,
        discountPercent: account?.discountPercent ?? 0,
        discountFixedMicros: account?.discountFixedMicros ?? null,
        extraAgentPriceMicros: account?.extraAgentPriceMicros ?? null,
        trialEndsAt:
          standing.access.state === "trial" ? standing.access.until : null,
        manualPaidThrough: account?.manualPaidThrough ?? null,
        billingName: contact.name,
        gstin: account?.gstin ?? "",
        billingEmail: contact.email,
        billingPhone: contact.phone,
        billingAddress: account?.billingAddress ?? workspace.address ?? "",
        billingState: account?.billingState ?? "",
      },
      accountPricing: pricing,
      planPayment: account?.planPayment ?? null,
      subscription: subscriptionView(subscription),
      walletMicros: wallet?.balanceMicros ?? 0,
      pending:
        pending && pending.status === "created"
          ? subscriptionView(pending)
          : null,
      // What the account's plan and extras come to at today's prices —
      // what the next checkout would be created at.
      quote: plan
        ? quote({
            plan,
            extraAgents,
            agents: account?.agents,
            settings,
            account: pricing,
          })
        : null,
      used: standing.used,
      seats: standing.seats,
      // Where a checkout made now would start charging — the date the page
      // promises before Razorpay is asked.
      nextStartAt: nextStartAt({
        live:
          subscription && isLiveStatus(subscription.status)
            ? subscription
            : null,
        access: standing.access,
        now: args.now,
      }),
    };
  },
});

/**
 * The Team page's human seats: whether one more person fits, and what to buy
 * when not. Null while billing is off, when nothing is locked.
 */
export const humanSeats = query({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  handler: async (ctx, args) => {
    const principal = await requireWorkspace(ctx, args.workspaceId);
    const workspace = await ctx.db.get("workspaces", args.workspaceId);
    if (!workspace) return null;

    const { settings, account, plan, seats } = await standingOf(
      ctx,
      workspace,
      args.now
    );
    if (!settings || !plan || !seats) return null;

    const upgrade = (await allPlans(ctx))
      .filter(
        (row) =>
          row.status === "active" &&
          planCurrency(row) === settings.currency &&
          row.includedHumanAgents > plan.includedHumanAgents
      )
      .sort((left, right) => left.priceMicros - right.priceMicros)[0];

    return {
      planName: plan.name,
      included: seats.human.included,
      used: seats.human.used,
      capacity:
        Math.max(seats.human.used, seats.human.included) +
        Math.max(0, seats.extra.bought - seats.extra.used),
      room: hasRoomFor(seats, "human"),
      currency: settings.currency,
      gstPercent: settings.gstPercent,
      seatMicros: roundToPaise(
        plan.perAgent?.humanMicros ??
          account?.extraAgentPriceMicros ??
          settings.extraAgentPriceMicros
      ),
      perAgent: isPerAgent(plan),
      upgrade: upgrade
        ? { name: upgrade.name, includedHumanAgents: upgrade.includedHumanAgents }
        : null,
      canBuy: principal.role !== "member",
    };
  },
});

/** Which desks a per-agent plan holds back, and why. Null for each that runs. */
export const deskBlocks = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.workspaceId);
    return {
      follow_up: await deskBlock(ctx, args.workspaceId, "follow_up"),
      marketing: await deskBlock(ctx, args.workspaceId, "marketing"),
    };
  },
});

/** Every platform-fee and wallet payment, newest first. */
export const payments = query({
  args: {
    workspaceId: v.id("workspaces"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "billing_plan");
    return await ctx.db
      .query("billingPayments")
      .withIndex("by_workspace_createdAt", (q) =>
        q.eq("workspaceId", args.workspaceId)
      )
      .order("desc")
      .paginate(args.paginationOpts);
  },
});

/** Who the tax invoice is made out to. The company's own call. */
export const updateBillingProfile = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    billingName: v.string(),
    gstin: v.string(),
    billingEmail: v.string(),
    billingPhone: v.string(),
    billingAddress: v.string(),
    billingState: v.string(),
  },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "billing_plan", "edit");
    const gstin = args.gstin.trim().toUpperCase();
    if (gstin && !isValidGstin(gstin)) {
      throw new ConvexError("That GSTIN is not 15 characters in the right pattern.");
    }
    const email = args.billingEmail.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ConvexError("Enter a billing email address.");
    }
    const phone = args.billingPhone.replace(/[\s-]/g, "");
    if (phone && !/^\+?[0-9]{8,15}$/.test(phone)) {
      throw new ConvexError(
        "Enter a phone number with its country code, e.g. +919876543210."
      );
    }

    const account = await ensureAccount(ctx, args.workspaceId);
    await ctx.db.patch("billingAccounts", account._id, {
      billingName: args.billingName.trim() || undefined,
      gstin: gstin || undefined,
      billingEmail: email || undefined,
      billingPhone: phone || undefined,
      billingAddress: args.billingAddress.trim() || undefined,
      billingState: args.billingState.trim() || undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// The platform's view — administrators only
// ---------------------------------------------------------------------------

/** Every account: plan, standing, seats, what it pays and what it holds. */
export const adminAccounts = query({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    const principal = await requireScope(ctx, "subscriptions");
    const settings = await billingSettings(ctx);
    const workspaces = (
      await ctx.db.query("workspaces").order("desc").take(1000)
    ).filter((workspace) => covers(principal, workspace._id));

    const rows = await Promise.all(
      workspaces.map(async (workspace) => {
        const standing = await standingOf(ctx, workspace, args.now, {
          settings,
        });
        const { account, plan, subscription } = standing;
        const wallet = await walletFor(ctx, workspace._id);
        const monthly: Quote | null =
          standing.settings && plan
            ? quote({
                plan,
                extraAgents: account?.extraAgents ?? 0,
                agents: account?.agents,
                settings: standing.settings,
                account,
              })
            : null;
        return {
          workspaceId: workspace._id,
          name: workspace.name,
          slug: workspace.slug,
          status: workspace.status,
          logoSrc: await logoSrcFor(ctx, workspace),
          currency: standing.settings?.currency ?? settings?.currency ?? "INR",
          access: standing.access,
          mode: account?.mode ?? ("trial" as const),
          planId: plan?._id ?? null,
          /** Set only when the account was put on a plan, not trialling one. */
          ownPlanId: account?.planId ?? null,
          planName: plan?.name ?? null,
          extraAgents: account?.extraAgents ?? 0,
          agents: account?.agents ?? null,
          discountPercent: account?.discountPercent ?? 0,
          discountFixedMicros: account?.discountFixedMicros ?? null,
          extraAgentPriceMicros: account?.extraAgentPriceMicros ?? null,
          trialEndsAt:
            standing.access.state === "trial"
              ? standing.access.until
              : (account?.trialEndsAt ?? null),
          manualPaidThrough: account?.manualPaidThrough ?? null,
          adminNote: account?.adminNote ?? "",
          planPayment: account?.planPayment ?? null,
          hiddenBillingTabs: account?.hiddenBillingTabs ?? [],
          subscription: subscriptionView(subscription),
          // What it is charged: the live subscription's fixed amount, or what
          // it would be charged at today's prices.
          monthlyMicros:
            subscription && LIVE.has(subscription.status)
              ? subscription.totalMicros
              : (monthly?.totalMicros ?? null),
          used: standing.used,
          seats: standing.seats,
          balanceMicros: wallet?.balanceMicros ?? 0,
          autoRecharge:
            account?.autoRecharge.enabled === true &&
            account.autoRecharge.tokenStatus === "confirmed",
        };
      })
    );

    return {
      enabled: settings !== null,
      currency: settings?.currency ?? "INR",
      gstPercent: settings?.gstPercent ?? null,
      extraAgentPriceMicros: settings?.extraAgentPriceMicros ?? null,
      plans: settings ? await allPlans(ctx) : [],
      currencies: settings ? allCurrencyTerms(settings) : [],
      accounts: rows,
    };
  },
});

/**
 * An administrator's arrangement for one account: its plan and extra agents,
 * its discount, how long its trial runs, or a manual billing period.
 *
 * Only the fields passed change; `null` clears an override. Moving an
 * account to manual billing is refused while Razorpay is still charging it —
 * it would be billed twice — so cancel the subscription first.
 */
export const adminUpdateAccount = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    planId: v.optional(v.id("billingPlans")),
    extraAgents: v.optional(v.number()),
    agents: v.optional(agentCounts),
    mode: v.optional(v.union(v.literal("trial"), v.literal("manual"))),
    trialEndsAt: v.optional(v.number()),
    manualPaidThrough: v.optional(v.union(v.number(), v.null())),
    discountPercent: v.optional(v.number()),
    discountAmount: v.optional(v.union(v.number(), v.null())),
    extraAgentPrice: v.optional(v.union(v.number(), v.null())),
    adminNote: v.optional(v.string()),
    currency: v.optional(v.string()),
    planPayment: v.optional(v.union(planPayment, v.null())),
    hiddenBillingTabs: v.optional(v.array(billingTab)),
  },
  handler: async (ctx, args) => {
    await requireScopedWorkspace(ctx, "subscriptions", args.workspaceId, "modify");
    const settings = await billingSettings(ctx);
    if (!settings) throw new ConvexError("Switch billing on first.");
    const account = await ensureAccount(ctx, args.workspaceId);
    const live = await liveSubscription(ctx, account);
    // Retrying and halted count too: either can still take a payment, and
    // an account relabelled underneath one would be billed twice.
    const charging = live !== null && CHARGEABLE.has(live.status);

    const patch: Partial<Doc<"billingAccounts">> = { updatedAt: Date.now() };
    const before =
      (await billingTermsFor(ctx, args.workspaceId))?.currency ??
      settings.currency;
    const currency = args.currency ?? before;
    if (currency !== before) {
      const offered = allCurrencyTerms(settings).map((terms) => terms.currency);
      if (!offered.includes(currency)) {
        throw new ConvexError(
          `${currency} has no terms yet. Add it on Plans & pricing first.`
        );
      }
      if (charging) {
        throw new ConvexError(
          "This account is still paying for a plan. Cancel its subscription before changing its currency."
        );
      }
      const wallet = await walletFor(ctx, args.workspaceId);
      if (wallet && wallet.balanceMicros !== 0) {
        throw new ConvexError(
          "The wallet still holds a balance in the old currency. Bring it to zero first."
        );
      }
      if (wallet)
        await ctx.db.patch("wallets", wallet._id, {
          currency,
          updatedAt: Date.now(),
        });
      patch.currency = currency;
      patch.discountFixedMicros = undefined;
      // The same plan in the new currency, when there is one.
      const current = account.planId
        ? await ctx.db.get("billingPlans", account.planId)
        : null;
      if (current && args.planId === undefined) {
        const twin = (await allPlans(ctx)).find(
          (plan) =>
            plan.code === current.code && planCurrency(plan) === currency
        );
        patch.planId = twin?._id;
      }
    }
    if (args.planId !== undefined) {
      const plan = await ctx.db.get("billingPlans", args.planId);
      if (!plan) throw new ConvexError("Plan not found");
      if (planCurrency(plan) !== currency) {
        throw new ConvexError(
          `That plan is priced in ${planCurrency(plan)}, and this account is billed in ${currency}.`
        );
      }
      patch.planId = args.planId;
    }
    if (args.extraAgents !== undefined) {
      if (
        !Number.isInteger(args.extraAgents) ||
        args.extraAgents < 0 ||
        args.extraAgents > MAX_EXTRA_AGENTS
      ) {
        throw new ConvexError(
          `Extra agents must be a whole number from 0 to ${MAX_EXTRA_AGENTS}.`
        );
      }
      patch.extraAgents = args.extraAgents;
    }
    if (args.agents !== undefined) {
      patch.agents = checkedAgents(args.agents);
    }
    if (args.mode !== undefined && charging) {
      throw new ConvexError(
        args.mode === "manual"
          ? "This account is still paying for a plan. Cancel its subscription before billing it by arrangement."
          : "This account is still paying for a plan, so it is not on a trial. Cancel its subscription first."
      );
    }
    if (args.mode !== undefined) {
      patch.mode = args.mode;
    } else if (charging) {
      patch.mode = live.source ?? "razorpay";
    }
    if (args.trialEndsAt !== undefined) patch.trialEndsAt = args.trialEndsAt;
    if (args.manualPaidThrough !== undefined) {
      patch.manualPaidThrough = args.manualPaidThrough ?? undefined;
    }
    if (args.discountPercent !== undefined) {
      if (
        !Number.isFinite(args.discountPercent) ||
        args.discountPercent < 0 ||
        args.discountPercent > 100
      ) {
        throw new ConvexError("A discount is a percentage from 0 to 100.");
      }
      patch.discountPercent = args.discountPercent || undefined;
      if (patch.discountPercent !== undefined) {
        patch.discountFixedMicros = undefined;
      }
    }
    if (args.discountAmount !== undefined) {
      if (args.discountPercent && args.discountAmount) {
        throw new ConvexError("A discount is a percentage or an amount, not both.");
      }
      if (
        args.discountAmount !== null &&
        (!Number.isFinite(args.discountAmount) || args.discountAmount < 0)
      ) {
        throw new ConvexError("A discount amount must be zero or more.");
      }
      patch.discountFixedMicros = args.discountAmount
        ? toMicros(args.discountAmount)
        : undefined;
      if (patch.discountFixedMicros !== undefined) {
        patch.discountPercent = undefined;
      }
    }
    if (args.extraAgentPrice !== undefined) {
      if (
        args.extraAgentPrice !== null &&
        (!Number.isFinite(args.extraAgentPrice) || args.extraAgentPrice < 0)
      ) {
        throw new ConvexError("An extra agent's price must be zero or more.");
      }
      patch.extraAgentPriceMicros =
        args.extraAgentPrice === null
          ? undefined
          : toMicros(args.extraAgentPrice);
    }
    if (args.adminNote !== undefined) {
      patch.adminNote = args.adminNote.trim() || undefined;
    }
    if (args.planPayment !== undefined) {
      patch.planPayment = args.planPayment ?? undefined;
    }
    if (args.hiddenBillingTabs !== undefined) {
      const hidden = [...new Set(args.hiddenBillingTabs)];
      patch.hiddenBillingTabs = hidden.length > 0 ? hidden : undefined;
    }
    await ctx.db.patch("billingAccounts", account._id, patch);

    // Wallet only puts the account on its plan, paid from the wallet, from
    // when what it has now ends: nobody has to check out for it.
    const onWallet =
      live !== null && live.source === "wallet" && CHARGEABLE.has(live.status);
    if (args.planPayment !== "wallet" || onWallet) return { walletPlan: null };
    const workspace = await ctx.db.get("workspaces", args.workspaceId);
    if (!workspace) throw new ConvexError("Workspace not found");
    const { plan } = await standingOf(ctx, workspace, Date.now());
    if (!plan) return { walletPlan: null };
    const saved = await ctx.db.get("billingAccounts", account._id);
    const { startAt } = await startWalletPlan(ctx, {
      workspaceId: args.workspaceId,
      planId: plan._id,
      extraAgents: saved?.extraAgents ?? 0,
      agents: isPerAgent(plan) ? (saved?.agents ?? { ai: 1, human: 0 }) : undefined,
      waitForTopUp: true,
    });
    return { walletPlan: { planName: plan.name, startAt } };
  },
});

// ---------------------------------------------------------------------------
// For convex/razorpay.ts
// ---------------------------------------------------------------------------

export async function checkoutTerms(
  ctx: QueryCtx,
  args: {
    workspaceId: Id<"workspaces">;
    planId: Id<"billingPlans">;
    extraAgents: number;
    agents?: AgentCounts;
    now: number;
    source: "razorpay" | "wallet";
  }
) {
  await requireArea(ctx, args.workspaceId, "billing_plan", "edit");
  const workspace = await ctx.db.get("workspaces", args.workspaceId);
  if (!workspace) throw new ConvexError("Workspace not found");
  const standing = await standingOf(ctx, workspace, args.now);
  const { settings, account, subscription } = standing;
  if (!settings) throw new ConvexError("Billing is not switched on yet.");
  if (account?.planPayment && account.planPayment !== args.source) {
    throw new ConvexError(
      account.planPayment === "wallet"
        ? "Plans on this account are paid from the wallet."
        : "Plans on this account are paid by card or UPI autopay, not from the wallet."
    );
  }

  // A hidden plan is still sold to whoever is on it — by choice, or as the
  // plan their trial runs on.
  const plan = await ctx.db.get("billingPlans", args.planId);
  if (
    !plan ||
    (plan.status !== "active" && plan._id !== standing.plan?._id)
  ) {
    throw new ConvexError("That plan is not available.");
  }
  if (planCurrency(plan) !== settings.currency) {
    throw new ConvexError(
      `That plan is priced in ${planCurrency(plan)}, and your account is billed in ${settings.currency}.`
    );
  }
  if (
    !Number.isInteger(args.extraAgents) ||
    args.extraAgents < 0 ||
    args.extraAgents > MAX_EXTRA_AGENTS
  ) {
    throw new ConvexError(
      `Extra agents must be a whole number from 0 to ${MAX_EXTRA_AGENTS}.`
    );
  }

  const agents = isPerAgent(plan)
    ? checkedAgents(args.agents ?? { ai: 0, human: 0 })
    : null;
  if (agents && agents.ai < 1) {
    throw new ConvexError(
      `The ${plan.name} plan needs at least one AI agent: the front desk.`
    );
  }
  const extraAgents = agents ? 0 : args.extraAgents;

  const live =
    subscription && LIVE.has(subscription.status) ? subscription : null;
  if (
    live &&
    !live.cancelAtCycleEnd &&
    (live.source ?? "razorpay") === args.source &&
    live.planId === plan._id &&
    live.extraAgents === extraAgents &&
    sameAgents(live.agents, agents)
  ) {
    throw new ConvexError("That is the plan you are already on.");
  }

  const priced = quote({
    plan,
    extraAgents,
    agents,
    settings,
    account,
  });
  if (toPaise(priced.totalMicros) < 100) {
    throw new ConvexError(
      `A subscription must come to at least ${formatMoney(MICROS, settings.currency, PLATFORM_LOCALE)} a month.`
    );
  }

  const startAt = nextStartAt({
    live,
    access: standing.access,
    now: args.now,
  });

  const pending = account?.pendingSubscriptionId
    ? await ctx.db.get("billingSubscriptions", account.pendingSubscriptionId)
    : null;

  return {
    workspace,
    settings,
    account,
    plan,
    agents,
    extraAgents,
    quote: priced,
    startAt,
    live,
    current: subscription,
    pending: pending && pending.status === "created" ? pending : null,
  };
}

/**
 * Everything a checkout needs, once the caller is known to be the company:
 * the plan, the price, and when the new subscription should start charging.
 *
 * A new subscription starts where the one before it is paid up to — the end
 * of a trial, or of the month already paid — so changing plan or adding an
 * agent never charges twice for the same days. The new limits apply as soon
 * as it is authorised.
 */
export const checkoutContext = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    planId: v.id("billingPlans"),
    extraAgents: v.number(),
    agents: v.optional(agentCounts),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const terms = await checkoutTerms(ctx, { ...args, source: "razorpay" });
    const { plan, agents, extraAgents, settings, workspace, account } = terms;

    const counts = agents ? `${agents.ai}a${agents.human}h` : String(extraAgents);
    const razorpayPlanKey = `${plan.code}:${counts}:${toPaise(terms.quote.totalMicros)}:${settings.currency}`;
    const cached = await ctx.db
      .query("razorpayPlans")
      .withIndex("by_key", (q) => q.eq("key", razorpayPlanKey))
      .unique();

    return {
      workspaceName: workspace.name,
      plan: { _id: plan._id, code: plan.code, name: plan.name },
      agents,
      quote: terms.quote,
      currency: settings.currency,
      startAt: terms.startAt,
      replacesId: terms.live?._id ?? null,
      razorpayPlanKey,
      razorpayPlanId: cached?.razorpayPlanId ?? null,
      // An unfinished checkout from before, to be withdrawn at Razorpay.
      abandonedRazorpayId: terms.pending?.razorpaySubscriptionId ?? null,
      prefill: (({ name, email, phone }) => ({ name, email, contact: phone }))(
        billingContact(account, workspace)
      ),
    };
  },
});

export const rememberRazorpayPlan = internalMutation({
  args: { key: v.string(), razorpayPlanId: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("razorpayPlans")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    if (existing) return existing.razorpayPlanId;
    await ctx.db.insert("razorpayPlans", {
      key: args.key,
      razorpayPlanId: args.razorpayPlanId,
      createdAt: Date.now(),
    });
    return args.razorpayPlanId;
  },
});

/** A subscription created at Razorpay, waiting for the company to authorise it. */
export const recordCreated = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    razorpaySubscriptionId: v.string(),
    razorpayPlanId: v.string(),
    planId: v.id("billingPlans"),
    extraAgents: v.number(),
    agents: v.optional(agentCounts),
    subtotalMicros: v.number(),
    gstMicros: v.number(),
    totalMicros: v.number(),
    currency: v.string(),
    startAt: v.optional(v.number()),
    shortUrl: v.optional(v.string()),
    replacesId: v.optional(v.id("billingSubscriptions")),
  },
  handler: async (ctx, args) => {
    const account = await ensureAccount(ctx, args.workspaceId);
    const now = Date.now();

    // The checkout it supersedes is withdrawn at Razorpay by the caller;
    // here it simply stops being the one the page offers.
    if (account.pendingSubscriptionId) {
      const previous = await ctx.db.get(
        "billingSubscriptions",
        account.pendingSubscriptionId
      );
      if (previous && previous.status === "created") {
        await ctx.db.patch("billingSubscriptions", previous._id, {
          status: "cancelled",
          updatedAt: now,
        });
      }
    }

    const subscriptionId = await ctx.db.insert("billingSubscriptions", {
      ...args,
      source: "razorpay",
      status: "created",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch("billingAccounts", account._id, {
      pendingSubscriptionId: subscriptionId,
      updatedAt: now,
    });
    return subscriptionId;
  },
});

/**
 * The subscription Checkout just authorised, if it is this workspace's own.
 * The Razorpay id is checked against what we stored, so a browser cannot
 * confirm somebody else's.
 */
export const confirmContext = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    razorpaySubscriptionId: v.string(),
  },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "billing_plan", "edit");
    const row = await ctx.db
      .query("billingSubscriptions")
      .withIndex("by_razorpay_id", (q) =>
        q.eq("razorpaySubscriptionId", args.razorpaySubscriptionId)
      )
      .unique();
    if (!row || row.workspaceId !== args.workspaceId) return null;
    return { razorpaySubscriptionId: row.razorpaySubscriptionId };
  },
});

/** The subscription a cancel is about. The company, or an administrator. */
export const cancelContext = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const principal = await requireArea(ctx, args.workspaceId, "billing_plan", "edit");
    if (principal.role === "admin" && !hasScope(principal, "subscriptions", "modify")) {
      throw new ConvexError("Your role can only view subscriptions.");
    }
    const account = await accountFor(ctx, args.workspaceId);
    const live = await liveSubscription(ctx, account);
    if (!live) return null;
    return {
      subscriptionId: live._id,
      source: live.source ?? ("razorpay" as const),
      razorpaySubscriptionId: live.razorpaySubscriptionId ?? null,
      status: live.status,
      charged: (live.paidCount ?? 0) > 0,
    };
  },
});

/** The Razorpay ids worth reading back: the live subscription and a pending one. */
export const refreshContext = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    await requireArea(ctx, args.workspaceId, "billing_plan", "edit");
    const account = await accountFor(ctx, args.workspaceId);
    const ids: string[] = [];
    for (const id of [
      account?.subscriptionId,
      account?.pendingSubscriptionId,
    ]) {
      if (!id) continue;
      const row = await ctx.db.get("billingSubscriptions", id);
      if (row?.razorpaySubscriptionId) ids.push(row.razorpaySubscriptionId);
    }
    return ids;
  },
});

export const markCancelAtCycleEnd = internalMutation({
  args: { subscriptionId: v.id("billingSubscriptions") },
  handler: async (ctx, args) => {
    await ctx.db.patch("billingSubscriptions", args.subscriptionId, {
      cancelAtCycleEnd: true,
      updatedAt: Date.now(),
    });
    return null;
  },
});
