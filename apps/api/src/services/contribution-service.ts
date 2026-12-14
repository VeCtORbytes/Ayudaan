import { eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { posts } from "../db/schema.js";
import { HttpError } from "../http-error.js";
import { LedgerService } from "./ledger-service.js";
import { PaymentService } from "./payment-service.js";

// Funded posts still accept money (overfunding is allowed); flagged,
// closed and draft posts don't.
const ACCEPTING_STATUSES = ["active", "funded"];

export interface ContributionResult {
  ledgerEntryId: number;
  hash: string;
}

/**
 * Orchestrates the shared "charge -> ledger -> raisedAmount -> funded
 * check" workflow that donations, likes, and comments all reduce to —
 * spec section 4.3: "every interaction is itself a micro-donation."
 * Composes PaymentService + LedgerService rather than duplicating this
 * pipeline in every route that can move money. Extracted from the
 * donate handler when likes/comments needed the exact same flow.
 */
export class ContributionService {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly ledgerService: LedgerService
  ) {}

  async contribute(
    postId: number,
    donorUserId: number | null,
    amountInPaise: number
  ): Promise<ContributionResult> {
    // Validate before charging: never take money for a post that can't
    // accept it.
    const [post] = await db
      .select({ status: posts.status })
      .from(posts)
      .where(eq(posts.id, postId))
      .limit(1);
    if (!post) throw new HttpError(404, "Post not found.");
    if (!ACCEPTING_STATUSES.includes(post.status)) {
      throw new HttpError(409, `Post is ${post.status} and not accepting contributions.`);
    }

    const { providerTransactionId } = await this.paymentService.charge(amountInPaise, { postId });
    const amountRupees = (amountInPaise / 100).toFixed(2);

    const entry = await this.ledgerService.recordDonation({
      postId,
      donorUserId,
      amount: amountRupees,
      providerTransactionId,
    });

    // One atomic statement: add the amount and flip active -> funded in the
    // same UPDATE, so concurrent donations can't race the funded check.
    // ponytail: separate from the ledger transaction — a crash between the
    // two leaves raisedAmount short; the ledger is the source of truth and
    // raisedAmount can be recomputed from it. Merge into one transaction
    // when the ledger is reworked (BUILD-PLAN 2.4/2.5).
    const newRaised = sql`${posts.raisedAmount} + ${amountRupees}`;
    await db
      .update(posts)
      .set({
        raisedAmount: newRaised,
        status: sql`CASE WHEN ${posts.status} = 'active' AND ${newRaised} >= ${posts.requestedAmount}
                         THEN 'funded'::post_status ELSE ${posts.status} END`,
      })
      .where(eq(posts.id, postId));

    return { ledgerEntryId: entry.id, hash: entry.hash };
  }
}
