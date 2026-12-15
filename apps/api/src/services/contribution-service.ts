import { eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { comments, donations, likes, posts } from "../db/schema.js";
import { HttpError } from "../http-error.js";
import type { PaymentEvent } from "../interfaces/payment-provider.js";
import { LedgerService } from "./ledger-service.js";
import { recordPendingPayouts } from "./payout-service.js";
import { PaymentService } from "./payment-service.js";

// Funded posts still accept money (overfunding is allowed); flagged,
// closed and draft posts don't.
const ACCEPTING_STATUSES = ["active", "funded"];
const MIN_AMOUNT_PAISE = 100; // ₹1, also the smallest payment Razorpay takes

export type ContributionPurpose = "donation" | "like" | "comment";

export interface StartedContribution {
  donationId: number;
  orderId: string;
  amountInPaise: number;
}

export interface ConfirmResult {
  donationId: number;
  postId: number;
  status: "confirmed" | "failed";
  alreadyProcessed: boolean;
  ledgerEntryId: number | null;
  commentId: number | null;
}

/**
 * Every way money comes in (a donation, or the ₹1 behind a like or comment;
 * spec section 4.3) goes through here, in two halves:
 *
 *   start()   — the donor clicks: check the post, create a payment order,
 *               save a pending donation.
 *   confirm() — the provider's signed webhook says paid or failed: in ONE
 *               transaction, mark the donation, write the ledger entry,
 *               add to the post's total, and publish the like/comment.
 *
 * confirm() is idempotent: the same webhook delivered twice records once.
 */
export class ContributionService {
  constructor(
    readonly paymentService: PaymentService,
    private readonly ledgerService: LedgerService
  ) {}

  async start(params: {
    postId: number;
    donorUserId: number | null;
    amountInPaise: number;
    purpose: ContributionPurpose;
    commentBody?: string;
  }): Promise<StartedContribution> {
    const { postId, amountInPaise } = params;
    if (!Number.isInteger(amountInPaise) || amountInPaise < MIN_AMOUNT_PAISE) {
      throw new HttpError(400, "The amount must be at least ₹1, in whole paise.");
    }
    // Check before creating an order: never ask anyone to pay a post that
    // can't accept money.
    const [post] = await db.select({ status: posts.status }).from(posts).where(eq(posts.id, postId)).limit(1);
    if (!post) throw new HttpError(404, "Post not found.");
    if (!ACCEPTING_STATUSES.includes(post.status)) {
      throw new HttpError(409, `Post is ${post.status} and not accepting contributions.`);
    }

    const order = await this.paymentService.createOrder(amountInPaise, `post-${postId}`);
    const [donation] = await db
      .insert(donations)
      .values({
        postId,
        donorUserId: params.donorUserId,
        purpose: params.purpose,
        amount: (amountInPaise / 100).toFixed(2),
        commentBody: params.commentBody ?? null,
        providerOrderId: order.orderId,
      })
      .returning({ id: donations.id });

    return { donationId: donation.id, orderId: order.orderId, amountInPaise };
  }

  /** Applies a payment result from a verified webhook. Null if the order isn't ours. */
  async confirm(event: PaymentEvent): Promise<ConfirmResult | null> {
    return db.transaction(async (tx) => {
      // Lock the donation row: a webhook delivered twice at the same moment
      // waits here, then sees it's already processed.
      const [donation] = await tx
        .select()
        .from(donations)
        .where(eq(donations.providerOrderId, event.orderId))
        .for("update");
      if (!donation) return null;

      const result = (
        status: "confirmed" | "failed",
        alreadyProcessed: boolean,
        ledgerEntryId: number | null,
        commentId: number | null = null
      ): ConfirmResult => ({ donationId: donation.id, postId: donation.postId, status, alreadyProcessed, ledgerEntryId, commentId });

      if (donation.status !== "pending") {
        return result(donation.status, true, donation.ledgerEntryId);
      }

      const amountPaise = Math.round(Number(donation.amount) * 100);
      if (event.type === "failed" || event.amountInPaise !== amountPaise) {
        // A captured amount that doesn't match the order is treated as a
        // failure, not silently recorded at the wrong amount.
        await tx
          .update(donations)
          .set({ status: "failed", providerPaymentId: event.paymentId })
          .where(eq(donations.id, donation.id));
        return result("failed", false, null);
      }

      const entry = await this.ledgerService.record(
        {
          kind: "donation",
          postId: donation.postId,
          donorUserId: donation.donorUserId,
          amount: donation.amount,
          providerTransactionId: event.paymentId,
          payload: { purpose: donation.purpose },
        },
        tx
      );

      await tx
        .update(donations)
        .set({ status: "confirmed", providerPaymentId: event.paymentId, ledgerEntryId: entry.id, confirmedAt: new Date() })
        .where(eq(donations.id, donation.id));

      // Add to the post's total and flip active -> funded in one statement.
      const newRaised = sql`${posts.raisedAmount} + ${donation.amount}`;
      const [updated] = await tx
        .update(posts)
        .set({
          raisedAmount: newRaised,
          status: sql`CASE WHEN ${posts.status} = 'active' AND ${newRaised} >= ${posts.requestedAmount}
                           THEN 'funded'::post_status ELSE ${posts.status} END`,
        })
        .where(eq(posts.id, donation.postId))
        .returning({ raisedAmount: posts.raisedAmount });

      // Escrow rows for this donation, split across the steps it fills.
      // (The ledger lock above makes confirmations run one at a time, so
      // "raised before" is exact.)
      const raisedBefore = (
        (Math.round(Number(updated.raisedAmount) * 100) - Math.round(Number(donation.amount) * 100)) / 100
      ).toFixed(2);
      await recordPendingPayouts(tx, donation, raisedBefore);

      let commentId: number | null = null;
      if (donation.purpose === "like" && donation.donorUserId) {
        await tx
          .insert(likes)
          .values({ postId: donation.postId, userId: donation.donorUserId, ledgerEntryId: entry.id })
          .onConflictDoNothing();
      } else if (donation.purpose === "comment" && donation.donorUserId && donation.commentBody) {
        const [comment] = await tx
          .insert(comments)
          .values({
            postId: donation.postId,
            userId: donation.donorUserId,
            ledgerEntryId: entry.id,
            body: donation.commentBody,
          })
          .returning({ id: comments.id });
        commentId = comment.id;
      }

      return result("confirmed", false, entry.id, commentId);
    });
  }
}
