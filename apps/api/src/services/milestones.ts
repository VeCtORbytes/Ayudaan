import { and, asc, eq, inArray } from "drizzle-orm";
import { db, type DbExecutor } from "../db/client.js";
import { milestones, posts } from "../db/schema.js";
import { HttpError } from "../http-error.js";
import { ledgerService } from "../ledger.js";

// Requests above this many rupees must be split into at least 2 steps,
// so the money isn't all handed over before any proof of work.
export const MULTI_MILESTONE_THRESHOLD_RUPEES = 50_000;
export const MAX_MILESTONES = 10;

// The step that is in progress: being worked on, waiting for proof
// review, or sent back for new proof.
export const CURRENT_STATUSES = ["open", "proof_submitted", "rejected"] as const;

export interface ParsedMilestone {
  title: string;
  amount: string; // rupees, always 2 decimals, e.g. "30000.00"
}

const toPaise = (rupees: string) => Math.round(Number(rupees) * 100);
const toRupees = (paise: number) => (paise / 100).toFixed(2);

/**
 * Checks the steps a post is created with and returns them cleaned up,
 * with their total. Throws a 400 HttpError with a message for the person
 * filling in the form.
 */
export function parseMilestones(raw: unknown): { milestones: ParsedMilestone[]; total: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, "Add at least one step, with a title and an amount.");
  }
  if (raw.length > MAX_MILESTONES) {
    throw new HttpError(400, `A post can have at most ${MAX_MILESTONES} steps.`);
  }

  let totalPaise = 0;
  const parsed = raw.map((m, i) => {
    const title = typeof m?.title === "string" ? m.title.trim().slice(0, 255) : "";
    if (!title) throw new HttpError(400, `Step ${i + 1} needs a title.`);
    const rupees = Number(m?.amount);
    const paise = Math.round(rupees * 100);
    if (!Number.isFinite(rupees) || paise <= 0 || Math.abs(paise - rupees * 100) > 1e-6 || paise > 1e13) {
      throw new HttpError(400, `Step ${i + 1} needs a positive amount in rupees (at most 2 decimals).`);
    }
    totalPaise += paise;
    return { title, amount: toRupees(paise) };
  });

  if (totalPaise > MULTI_MILESTONE_THRESHOLD_RUPEES * 100 && parsed.length < 2) {
    throw new HttpError(
      400,
      `Requests over ₹${MULTI_MILESTONE_THRESHOLD_RUPEES.toLocaleString("en-IN")} must be split into at least 2 steps.`
    );
  }
  return { milestones: parsed, total: toRupees(totalPaise) };
}

/**
 * How much each step has raised. Donations fill the steps in order: step 1
 * first, then step 2, and so on. Anything beyond the last step's amount
 * (overfunding) only shows in the post's total.
 */
export function milestoneRaised(raisedAmount: string, steps: Array<{ amount: string }>): string[] {
  let remaining = toPaise(raisedAmount);
  return steps.map((step) => {
    const take = Math.max(0, Math.min(remaining, toPaise(step.amount)));
    remaining -= take;
    return toRupees(take);
  });
}

/**
 * Creates a post and its steps together: step 1 starts open, the rest
 * locked. requestedAmount is the steps' total.
 */
export async function createPostWithMilestones(
  values: Omit<typeof posts.$inferInsert, "requestedAmount">,
  rawMilestones: unknown
): Promise<{ id: number }> {
  const { milestones: steps, total } = parseMilestones(rawMilestones);
  return db.transaction(async (tx) => {
    const [post] = await tx
      .insert(posts)
      .values({ ...values, requestedAmount: total })
      .returning({ id: posts.id });
    const [first] = await tx
      .insert(milestones)
      .values(
        steps.map((step, i) => ({
          postId: post.id,
          seq: i + 1,
          title: step.title,
          amount: step.amount,
          status: i === 0 ? ("open" as const) : ("locked" as const),
        }))
      )
      .returning({ id: milestones.id, seq: milestones.seq, title: milestones.title, amount: milestones.amount });
    // Step 1 opens with the post, so the ledger records it like any other opening.
    await ledgerService.record(
      { kind: "milestone_opened", postId: post.id, amount: first.amount, payload: { milestoneId: first.id, seq: first.seq, title: first.title } },
      tx
    );
    return post;
  });
}

/** The step currently in progress for a post, or null if every step is approved. */
export async function currentMilestone(postId: number, tx: DbExecutor = db) {
  const [step] = await tx
    .select()
    .from(milestones)
    .where(and(eq(milestones.postId, postId), inArray(milestones.status, [...CURRENT_STATUSES])))
    .orderBy(asc(milestones.seq))
    .limit(1);
  return step ?? null;
}
