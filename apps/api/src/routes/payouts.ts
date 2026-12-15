import { eq, sql } from "drizzle-orm";
import { Router } from "express";
import { logAdminAction } from "../admin-actions.js";
import { requireDevAuth } from "../auth/middleware.js";
import { db } from "../db/client.js";
import { organizations, payoutAccounts, payouts, users } from "../db/schema.js";
import { ledgerService } from "../ledger.js";
import { payoutProvider } from "../providers.js";
import { PayoutService } from "../services/payout-service.js";

// One shared PayoutService for every route that moves escrowed money.
export const payoutService = new PayoutService(payoutProvider, ledgerService);

/** Runs settle() without failing the request: a provider error just means it retries next time. */
export async function settleQuietly(postId: number) {
  try {
    await payoutService.settle(postId);
  } catch (err) {
    console.error(`Payout settlement for post ${postId} failed; it will retry on the next event.`, err);
  }
}

export const payoutsRouter = Router();

// Every payout account with how much is held and released, for the admin.
payoutsRouter.get("/payout-accounts", requireDevAuth, async (_req, res) => {
  const rows = await db
    .select({
      id: payoutAccounts.id,
      organizationName: organizations.name,
      userName: users.displayName,
      userEmail: users.email,
      frozen: payoutAccounts.frozen,
      frozenReason: payoutAccounts.frozenReason,
      held: sql<string>`coalesce(sum(${payouts.amount}) filter (where ${payouts.status} <> 'released'), 0)`,
      released: sql<string>`coalesce(sum(${payouts.amount}) filter (where ${payouts.status} = 'released'), 0)`,
    })
    .from(payoutAccounts)
    .leftJoin(organizations, eq(payoutAccounts.organizationId, organizations.id))
    .leftJoin(users, eq(payoutAccounts.userId, users.id))
    .leftJoin(payouts, eq(payouts.payoutAccountId, payoutAccounts.id))
    .groupBy(payoutAccounts.id, organizations.name, users.displayName, users.email)
    .orderBy(payoutAccounts.id);

  res.json(
    rows.map((r) => ({
      id: r.id,
      recipientName: r.organizationName ?? r.userName ?? r.userEmail ?? "Unknown",
      frozen: r.frozen,
      frozenReason: r.frozenReason,
      held: Number(r.held).toFixed(2),
      released: Number(r.released).toFixed(2),
    }))
  );
});

// Freeze or unfreeze a payout account (spec section 9: payout freezes are
// logged with actor, time and reason). While frozen, nothing is released
// to it; unfreezing releases everything that came due meanwhile.
payoutsRouter.post("/payout-accounts/:id/:action", requireDevAuth, async (req, res) => {
  const accountId = Number(req.params.id);
  const { action } = req.params;
  const { reason } = req.body ?? {};
  if (!Number.isInteger(accountId) || (action !== "freeze" && action !== "unfreeze")) {
    res.status(404).json({ message: "Not found." });
    return;
  }
  if (typeof reason !== "string" || !reason.trim()) {
    res.status(400).json({ message: "A reason is required." });
    return;
  }
  const freeze = action === "freeze";
  const why = reason.trim().slice(0, 2000);

  const updated = await db.transaction(async (tx) => {
    const [account] = await tx
      .update(payoutAccounts)
      .set({ frozen: freeze, frozenReason: freeze ? why : null })
      .where(eq(payoutAccounts.id, accountId))
      .returning({ id: payoutAccounts.id, frozen: payoutAccounts.frozen });
    if (!account) return null;
    await logAdminAction(tx, req, {
      action: freeze ? "payouts.freeze" : "payouts.unfreeze",
      targetType: "payout_account",
      targetId: accountId,
      reason: why,
    });
    return account;
  });

  if (!updated) {
    res.status(404).json({ message: "Payout account not found." });
    return;
  }
  if (!freeze) {
    try {
      await payoutService.settleAccount(accountId);
    } catch (err) {
      console.error(`Releasing payouts after unfreezing account ${accountId} failed; it will retry later.`, err);
    }
  }
  res.json(updated);
});
