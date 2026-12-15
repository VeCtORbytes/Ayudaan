import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { attachIndividualIfPresent, requireIndividualAuth } from "../auth/middleware.js";
import { db } from "../db/client.js";
import { comments, likes, users } from "../db/schema.js";
import type { ContributionPurpose } from "../services/contribution-service.js";
import { completeMockPayment, contributionService } from "./payments.js";

export const interactionsRouter = Router();

/**
 * Starts the ₹1 payment behind a like or comment. With mocked payments it
 * is confirmed straight away (through the same signed-webhook path a real
 * payment takes), so there's no checkout dialog for ₹1. With a real
 * provider, the web app gets a checkout to open instead (BUILD-PLAN 6.1),
 * and the like/comment appears once the webhook confirms it.
 */
async function payInteraction(postId: number, userId: number, purpose: ContributionPurpose, commentBody?: string) {
  const started = await contributionService.start({
    postId,
    donorUserId: userId,
    amountInPaise: INTERACTION_FEE_PAISE,
    purpose,
    commentBody,
  });
  if (contributionService.paymentService.checkout !== "mock") {
    return { confirmed: null, checkout: { provider: contributionService.paymentService.checkout, orderId: started.orderId, amountInPaise: started.amountInPaise } };
  }
  return { confirmed: await completeMockPayment(started.orderId, "paid"), checkout: null };
}

// ₹1 — spec section 4.3's "pay to interact" gate, made real. Every like
// and comment is a real payment through ContributionService: a ledger
// entry and a bump to the post's raisedAmount, not a cosmetic label.
const INTERACTION_FEE_PAISE = 100;

interactionsRouter.get("/posts/:id/likes", attachIndividualIfPresent, async (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId)) {
    res.status(400).json({ message: "Invalid post id." });
    return;
  }

  const rows = await db.select().from(likes).where(eq(likes.postId, postId));
  const likedByMe = req.user ? rows.some((r) => r.userId === req.user!.userId) : false;
  res.json({ count: rows.length, likedByMe });
});

// A like can't be un-given once made — it's a real ₹1 donation, not a
// toggleable reaction. Double-clicking (or a retried request) is
// idempotent: an existing like just returns the current state rather
// than charging twice.
interactionsRouter.post("/posts/:id/like", requireIndividualAuth, async (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId)) {
    res.status(400).json({ message: "Invalid post id." });
    return;
  }

  const [existing] = await db
    .select()
    .from(likes)
    .where(and(eq(likes.postId, postId), eq(likes.userId, req.user!.userId)))
    .limit(1);

  if (existing) {
    res.json({ liked: true, alreadyLiked: true });
    return;
  }

  const { confirmed, checkout } = await payInteraction(postId, req.user!.userId, "like");
  if (checkout) {
    res.status(202).json({ liked: false, alreadyLiked: false, checkout });
    return;
  }
  res.status(201).json({ liked: confirmed?.status === "confirmed", alreadyLiked: false });
});

interactionsRouter.get("/posts/:id/comments", async (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId)) {
    res.status(400).json({ message: "Invalid post id." });
    return;
  }

  const rows = await db
    .select({
      id: comments.id,
      postId: comments.postId,
      body: comments.body,
      createdAt: comments.createdAt,
      authorDisplayName: users.displayName,
      authorEmail: users.email,
    })
    .from(comments)
    .innerJoin(users, eq(comments.userId, users.id))
    .where(eq(comments.postId, postId))
    .orderBy(comments.createdAt);

  res.json(
    rows.map((r) => ({
      id: r.id,
      postId: r.postId,
      body: r.body,
      authorDisplayName: r.authorDisplayName ?? r.authorEmail ?? "Someone",
      createdAt: r.createdAt.toISOString(),
    }))
  );
});

// Comments require a real Default Login session (not attach-if-present)
// — unlike donations, an anonymous comment doesn't fit the "social feed"
// this round is building toward: a comment is only meaningful attached
// to a visible identity.
interactionsRouter.post("/posts/:id/comments", requireIndividualAuth, async (req, res) => {
  const postId = Number(req.params.id);
  const { body } = req.body ?? {};

  if (!Number.isInteger(postId)) {
    res.status(400).json({ message: "Invalid post id." });
    return;
  }
  if (typeof body !== "string" || !body.trim()) {
    res.status(400).json({ message: "body is required." });
    return;
  }

  const { confirmed, checkout } = await payInteraction(postId, req.user!.userId, "comment", body.trim());
  if (checkout) {
    res.status(202).json({ checkout });
    return;
  }
  if (!confirmed?.commentId) {
    res.status(402).json({ message: "The ₹1 payment didn't go through, so the comment wasn't posted." });
    return;
  }
  const [comment] = await db.select().from(comments).where(eq(comments.id, confirmed.commentId));

  res.status(201).json({
    id: comment.id,
    postId: comment.postId,
    body: comment.body,
    createdAt: comment.createdAt.toISOString(),
  });
});
