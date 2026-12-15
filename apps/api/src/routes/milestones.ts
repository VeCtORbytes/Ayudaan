import { and, asc, count, eq, inArray } from "drizzle-orm";
import { Router } from "express";
import { logAdminAction } from "../admin-actions.js";
import { requireDevAuth } from "../auth/middleware.js";
import { db } from "../db/client.js";
import { milestones, organizations, posts, proofOfUse, users } from "../db/schema.js";
import { ledgerService } from "../ledger.js";
import { settleQuietly } from "./payouts.js";

export const milestonesRouter = Router();

// The admin's proof review queue: every step whose proof is waiting for a
// decision, with its post and the proof files.
milestonesRouter.get("/milestones/pending-review", requireDevAuth, async (_req, res) => {
  const rows = await db
    .select({
      id: milestones.id,
      postId: milestones.postId,
      seq: milestones.seq,
      title: milestones.title,
      amount: milestones.amount,
      postTitle: posts.title,
      authorName: organizations.name,
      authorUserName: users.displayName,
    })
    .from(milestones)
    .innerJoin(posts, eq(milestones.postId, posts.id))
    .leftJoin(organizations, eq(posts.authorOrganizationId, organizations.id))
    .leftJoin(users, eq(posts.authorUserId, users.id))
    .where(eq(milestones.status, "proof_submitted"))
    .orderBy(asc(milestones.id));

  if (rows.length === 0) {
    res.json([]);
    return;
  }

  const postIds = [...new Set(rows.map((r) => r.postId))];
  const [proofs, stepCounts] = await Promise.all([
    db
      .select()
      .from(proofOfUse)
      .where(inArray(proofOfUse.milestoneId, rows.map((r) => r.id)))
      .orderBy(asc(proofOfUse.uploadedAt)),
    db
      .select({ postId: milestones.postId, total: count() })
      .from(milestones)
      .where(inArray(milestones.postId, postIds))
      .groupBy(milestones.postId),
  ]);

  res.json(
    rows.map((r) => ({
      id: r.id,
      postId: r.postId,
      postTitle: r.postTitle,
      authorName: r.authorName ?? r.authorUserName ?? "Unknown",
      seq: r.seq,
      stepCount: stepCounts.find((c) => c.postId === r.postId)?.total ?? r.seq,
      title: r.title,
      amount: r.amount,
      proofs: proofs
        .filter((p) => p.milestoneId === r.id)
        .map((p) => ({ id: p.id, documentUrl: p.documentUrl, uploadedAt: p.uploadedAt.toISOString() })),
    }))
  );
});

// Admin decision on a step's proof. Approve: the step is done and the next
// one opens (from BUILD-PLAN 2.5 this also releases its money); approving
// the last step completes the post. Reject: the author sees the reason
// and uploads new proof. A reason is required either way, and the decision
// is saved together with its audit-log row.
milestonesRouter.post("/milestones/:id/review", requireDevAuth, async (req, res) => {
  const milestoneId = Number(req.params.id);
  const { decision, reason } = req.body ?? {};
  if (!Number.isInteger(milestoneId)) {
    res.status(400).json({ message: "Invalid milestone id." });
    return;
  }
  if (decision !== "approve" && decision !== "reject") {
    res.status(400).json({ message: 'decision must be "approve" or "reject".' });
    return;
  }
  if (typeof reason !== "string" || !reason.trim()) {
    res.status(400).json({ message: "A reason is required." });
    return;
  }
  const why = reason.trim().slice(0, 2000);
  const approve = decision === "approve";

  const result = await db.transaction(async (tx) => {
    // Only a step waiting for review can be decided on, checked inside the
    // UPDATE so two admins clicking at once can't both win.
    const [step] = await tx
      .update(milestones)
      .set(approve ? { status: "approved", reviewNote: null } : { status: "rejected", reviewNote: why })
      .where(and(eq(milestones.id, milestoneId), eq(milestones.status, "proof_submitted")))
      .returning({
        id: milestones.id,
        postId: milestones.postId,
        seq: milestones.seq,
        title: milestones.title,
        status: milestones.status,
      });
    if (!step) return null;

    let nextMilestoneId: number | null = null;
    let postCompleted = false;
    if (approve) {
      // Public record of the decision, with the fingerprints of the proof
      // files it was based on.
      const proofs = await tx
        .select({ documentHash: proofOfUse.documentHash })
        .from(proofOfUse)
        .where(eq(proofOfUse.milestoneId, step.id))
        .orderBy(asc(proofOfUse.id));
      await ledgerService.record(
        {
          kind: "proof_approved",
          postId: step.postId,
          payload: { milestoneId: step.id, seq: step.seq, title: step.title, documentHashes: proofs.map((p) => p.documentHash) },
        },
        tx
      );

      const [next] = await tx
        .update(milestones)
        .set({ status: "open" })
        .where(
          and(eq(milestones.postId, step.postId), eq(milestones.seq, step.seq + 1), eq(milestones.status, "locked"))
        )
        .returning({ id: milestones.id, seq: milestones.seq, title: milestones.title, amount: milestones.amount });
      nextMilestoneId = next?.id ?? null;
      if (next) {
        await ledgerService.record(
          {
            kind: "milestone_opened",
            postId: step.postId,
            amount: next.amount,
            payload: { milestoneId: next.id, seq: next.seq, title: next.title },
          },
          tx
        );
      }

      if (!next) {
        // That was the last step: the post is complete.
        const closed = await tx
          .update(posts)
          .set({ status: "closed" })
          .where(and(eq(posts.id, step.postId), inArray(posts.status, ["active", "funded"])))
          .returning({ id: posts.id });
        postCompleted = closed.length > 0;
      }
    }

    await logAdminAction(tx, req, {
      action: approve ? "milestone.approve" : "milestone.reject",
      targetType: "milestone",
      targetId: milestoneId,
      reason: why,
    });
    return { id: step.id, postId: step.postId, status: step.status, nextMilestoneId, postCompleted };
  });

  if (!result) {
    const [exists] = await db.select({ id: milestones.id }).from(milestones).where(eq(milestones.id, milestoneId));
    res
      .status(exists ? 409 : 404)
      .json({ message: exists ? "This step isn't waiting for proof review." : "Milestone not found." });
    return;
  }
  // The next step is open now: release the money held for it.
  if (approve) await settleQuietly(result.postId);
  res.json(result);
});
