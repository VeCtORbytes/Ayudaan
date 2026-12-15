import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import { db, type DbExecutor } from "../db/client.js";
import { donations, milestones, organizations, payoutAccounts, payouts, posts, users } from "../db/schema.js";
import type { PayoutProvider } from "../interfaces/payout-provider.js";
import type { LedgerService } from "./ledger-service.js";

const toPaise = (rupees: string) => Math.round(Number(rupees) * 100);
const toRupees = (paise: number) => (paise / 100).toFixed(2);

/**
 * Splits a donation across a post's steps in fill order, given how much
 * the post had raised before it. Anything beyond the last step's amount
 * (overfunding) goes to the last step, so no money is left unassigned.
 */
export function allocateDonation(
  raisedBeforePaise: number,
  donationPaise: number,
  steps: Array<{ id: number; amountPaise: number }>
): Array<{ milestoneId: number; paise: number }> {
  const result: Array<{ milestoneId: number; paise: number }> = [];
  let filledBefore = raisedBeforePaise;
  let remaining = donationPaise;
  steps.forEach((step, i) => {
    if (remaining <= 0) return;
    const isLast = i === steps.length - 1;
    const space = Math.max(0, step.amountPaise - Math.max(0, filledBefore));
    const take = isLast ? remaining : Math.min(remaining, space);
    filledBefore -= step.amountPaise;
    if (take > 0) {
      result.push({ milestoneId: step.id, paise: take });
      remaining -= take;
    }
  });
  return result;
}

/**
 * Records the escrow rows for a just-confirmed donation, as "pending".
 * Runs inside the payment confirmation's transaction, so a confirmed
 * donation always has its payout rows. Talking to the payout provider
 * happens afterwards, in PayoutService.settle().
 */
export async function recordPendingPayouts(
  tx: DbExecutor,
  donation: { id: number; postId: number; amount: string },
  raisedBefore: string
) {
  const steps = await tx
    .select({ id: milestones.id, amount: milestones.amount })
    .from(milestones)
    .where(eq(milestones.postId, donation.postId))
    .orderBy(asc(milestones.seq));
  const parts = allocateDonation(
    toPaise(raisedBefore),
    toPaise(donation.amount),
    steps.map((s) => ({ id: s.id, amountPaise: toPaise(s.amount) }))
  );
  if (parts.length > 0) {
    await tx
      .insert(payouts)
      .values(parts.map((p) => ({ donationId: donation.id, milestoneId: p.milestoneId, amount: toRupees(p.paise) })));
  }
}

type Recipient = { organizationId: number } | { userId: number };

/**
 * Escrow (BUILD-PLAN 2.5). A step's money is released to the recipient
 * once that step is open: step 1 right away, later steps after the
 * previous step's proof is approved. A frozen payout account gets nothing
 * released until it's unfrozen.
 */
export class PayoutService {
  constructor(
    private readonly provider: PayoutProvider,
    private readonly ledgerService: LedgerService
  ) {}

  /** The recipient's payout account, created at the provider the first time. */
  async ensureAccount(recipient: Recipient) {
    const match =
      "organizationId" in recipient
        ? eq(payoutAccounts.organizationId, recipient.organizationId)
        : eq(payoutAccounts.userId, recipient.userId);
    const [existing] = await db.select().from(payoutAccounts).where(match);
    if (existing) return existing;

    const name =
      "organizationId" in recipient
        ? (await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, recipient.organizationId)))[0]?.name
        : (await db.select({ name: users.displayName, email: users.email }).from(users).where(eq(users.id, recipient.userId))).map((u) => u.name ?? u.email)[0];
    const { accountId } = await this.provider.createLinkedAccount({ name: name ?? "Recipient" });
    await db
      .insert(payoutAccounts)
      .values({ ...recipient, providerAccountId: accountId })
      .onConflictDoNothing();
    const [account] = await db.select().from(payoutAccounts).where(match);
    return account;
  }

  /**
   * Moves a post's money along: creates held transfers for new payouts,
   * then releases every held payout whose step is open. Safe to call any
   * number of times, even concurrently: each payout row is locked while
   * it's worked on, and a failed provider call leaves the row to be
   * retried on the next call.
   */
  async settle(postId: number) {
    const pending = await db
      .select({ id: payouts.id })
      .from(payouts)
      .innerJoin(donations, eq(payouts.donationId, donations.id))
      .where(and(eq(donations.postId, postId), eq(payouts.status, "pending")));

    if (pending.length > 0) {
      const [post] = await db
        .select({ orgId: posts.authorOrganizationId, userId: posts.authorUserId })
        .from(posts)
        .where(eq(posts.id, postId));
      const account = await this.ensureAccount(post.orgId ? { organizationId: post.orgId } : { userId: post.userId! });

      for (const { id } of pending) {
        await db.transaction(async (tx) => {
          const [row] = await tx
            .select({ id: payouts.id, amount: payouts.amount, paymentId: donations.providerPaymentId })
            .from(payouts)
            .innerJoin(donations, eq(payouts.donationId, donations.id))
            .where(and(eq(payouts.id, id), eq(payouts.status, "pending")))
            .for("update", { of: payouts, skipLocked: true });
          if (!row) return; // someone else is handling it, or already did
          const { transferId } = await this.provider.holdTransfer({
            paymentId: row.paymentId!,
            accountId: account.providerAccountId,
            amountInPaise: toPaise(row.amount),
          });
          await tx
            .update(payouts)
            .set({ status: "held", providerTransferId: transferId, payoutAccountId: account.id })
            .where(eq(payouts.id, row.id));
        });
      }
    }

    // Release held money for every step that is open (or past it).
    const due = await db
      .select({ id: payouts.id })
      .from(payouts)
      .innerJoin(milestones, eq(payouts.milestoneId, milestones.id))
      .where(and(eq(milestones.postId, postId), eq(payouts.status, "held"), ne(milestones.status, "locked")));

    for (const { id } of due) {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .select({
            id: payouts.id,
            transferId: payouts.providerTransferId,
            accountId: payouts.payoutAccountId,
            amount: payouts.amount,
            milestoneId: payouts.milestoneId,
          })
          .from(payouts)
          .where(and(eq(payouts.id, id), eq(payouts.status, "held")))
          .for("update", { skipLocked: true });
        if (!row) return;
        // Share-lock the account: a freeze happening right now waits for us,
        // and we see a freeze that already happened.
        const [account] = await tx
          .select({ frozen: payoutAccounts.frozen })
          .from(payoutAccounts)
          .where(eq(payoutAccounts.id, row.accountId!))
          .for("share");
        if (account?.frozen) return;
        await this.provider.releaseTransfer(row.transferId!);
        await tx.update(payouts).set({ status: "released", releasedAt: new Date() }).where(eq(payouts.id, row.id));
        // Public record of the money going out. The transfer ID makes it
        // impossible to record the same release twice.
        await this.ledgerService.record(
          {
            kind: "payout",
            postId,
            amount: row.amount,
            providerTransactionId: row.transferId,
            payload: { milestoneId: row.milestoneId, payoutId: row.id, payoutAccountId: row.accountId },
          },
          tx
        );
      });
    }
  }

  /** Settles every post of an account's recipient (used after unfreezing). */
  async settleAccount(accountId: number) {
    const [account] = await db.select().from(payoutAccounts).where(eq(payoutAccounts.id, accountId));
    if (!account) return;
    const owned = await db
      .select({ id: posts.id })
      .from(posts)
      .where(
        or(
          account.organizationId ? eq(posts.authorOrganizationId, account.organizationId) : undefined,
          account.userId ? eq(posts.authorUserId, account.userId) : undefined
        )
      );
    for (const { id } of owned) await this.settle(id);
  }
}

/** Held and released totals per step, for showing escrow on post cards. */
export async function payoutTotalsByMilestone(milestoneIds: number[]) {
  const totals = new Map<number, { held: number; released: number }>();
  if (milestoneIds.length === 0) return totals;
  const rows = await db
    .select({ milestoneId: payouts.milestoneId, status: payouts.status, amount: payouts.amount })
    .from(payouts)
    .where(inArray(payouts.milestoneId, milestoneIds));
  for (const r of rows) {
    const t = totals.get(r.milestoneId) ?? { held: 0, released: 0 };
    if (r.status === "released") t.released += toPaise(r.amount);
    else t.held += toPaise(r.amount); // pending counts as held: received, not released
    totals.set(r.milestoneId, t);
  }
  return totals;
}
