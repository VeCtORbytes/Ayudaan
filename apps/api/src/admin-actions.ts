import type { Request } from "express";
import { Router } from "express";
import { desc } from "drizzle-orm";
import { requireDevAuth } from "./auth/middleware.js";
import { db } from "./db/client.js";
import { adminActions } from "./db/schema.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface AdminActionInput {
  action: string; // e.g. "org.approve"
  targetType: string; // e.g. "organization"
  targetId: number;
  reason: string;
}

/**
 * The only way to write the admin audit log (spec section 9). Pass the
 * transaction that makes the change itself, so the change and its log row
 * are saved together or not at all.
 */
export async function logAdminAction(tx: Tx, req: Request, input: AdminActionInput) {
  if (!req.devSession) throw new Error("logAdminAction called without an admin session.");
  await tx.insert(adminActions).values({ actorType: "dev", actor: req.devSession.email, ...input });
}

export const adminActionsRouter = Router();

// The most recent admin actions, newest first, for the admin page.
adminActionsRouter.get("/admin-actions", requireDevAuth, async (_req, res) => {
  const rows = await db.select().from(adminActions).orderBy(desc(adminActions.id)).limit(100);
  res.json(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
});
