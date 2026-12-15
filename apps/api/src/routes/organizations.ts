import { and, eq, inArray } from "drizzle-orm";
import { Router } from "express";
import multer from "multer";
import { logAdminAction } from "../admin-actions.js";
import { payoutService } from "./payouts.js";
import { requireDevAuth, requireOrgAuth } from "../auth/middleware.js";
import { db } from "../db/client.js";
import { orgDocuments, organizations } from "../db/schema.js";
import { documentStorage } from "../providers.js";
import { PostQueryService } from "../services/post-query-service.js";

const DOC_TYPES = orgDocuments.docType.enumValues;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function toPublicDocument(d: typeof orgDocuments.$inferSelect) {
  return {
    id: d.id,
    organizationId: d.organizationId,
    docType: d.docType,
    docNumber: d.docNumber,
    documentUrl: d.documentUrl,
    documentHash: d.documentHash,
    status: d.status,
    reviewNote: d.reviewNote,
    uploadedAt: d.uploadedAt.toISOString(),
  };
}

export const organizationsRouter = Router();

const postQueryService = new PostQueryService();

async function getOrganization(organizationId: number) {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  return org ?? null;
}

// The admin review queue: organizations waiting for a decision. Gated
// behind requireDevAuth as a stand-in for a real Platform Staff role (see
// docs/ARCHITECTURE.md). Rejected orgs leave the queue until they upload
// new documents.
//
// Registered before /organizations/:id on purpose — otherwise Express
// would try to parse "pending" as a numeric id and 400 before this
// handler is ever reached.
organizationsRouter.get("/organizations/pending", requireDevAuth, async (_req, res) => {
  const pending = await db
    .select()
    .from(organizations)
    .where(eq(organizations.reviewStatus, "pending"))
    .orderBy(organizations.createdAt);

  // The admin needs each org's uploaded papers to review it.
  const docs = pending.length
    ? await db
        .select()
        .from(orgDocuments)
        .where(inArray(orgDocuments.organizationId, pending.map((o) => o.id)))
        .orderBy(orgDocuments.uploadedAt)
    : [];

  res.json(
    pending.map((o) => ({
      id: o.id,
      name: o.name,
      orgType: o.orgType,
      darpanId: o.darpanId,
      reg12a80g: o.reg12a80g,
      csr1Registered: o.csr1Registered,
      verificationTier: o.verificationTier,
      createdAt: o.createdAt.toISOString(),
      documents: docs.filter((d) => d.organizationId === o.id).map(toPublicDocument),
    }))
  );
});

// An org admin uploads one registration document (multipart/form-data:
// "file", "docType", optional "docNumber"). Only an admin of THIS org may
// upload to it; the org id in their login token must match the URL.
organizationsRouter.post(
  "/organizations/:id/documents",
  requireOrgAuth,
  upload.single("file"),
  async (req, res) => {
    const organizationId = Number(req.params.id);
    const session = req.orgSession!;
    if (session.organizationId !== organizationId || session.role !== "admin") {
      res.status(403).json({ message: "Only this organization's admin can upload its documents." });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: 'file is required (multipart/form-data field "file").' });
      return;
    }
    const { docType, docNumber } = req.body ?? {};
    if (!DOC_TYPES.includes(docType)) {
      res.status(400).json({ message: `docType must be one of: ${DOC_TYPES.join(", ")}.` });
      return;
    }

    const stored = await documentStorage.save(req.file.buffer, req.file.originalname);
    const doc = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(orgDocuments)
        .values({
          organizationId,
          docType,
          docNumber: typeof docNumber === "string" && docNumber.trim() ? docNumber.trim().slice(0, 64) : null,
          documentUrl: stored.url,
          documentHash: stored.hash,
        })
        .returning();
      // A rejected org that uploads corrected papers goes back into the
      // admin queue.
      await tx
        .update(organizations)
        .set({ reviewStatus: "pending", reviewNote: null })
        .where(and(eq(organizations.id, organizationId), eq(organizations.reviewStatus, "rejected")));
      return inserted;
    });

    res.status(201).json(toPublicDocument(doc));
  }
);

// An organization's own review status, the reason if it was rejected, and
// its documents. Only members of that organization can see this.
organizationsRouter.get("/organizations/:id/verification", requireOrgAuth, async (req, res) => {
  const organizationId = Number(req.params.id);
  if (req.orgSession!.organizationId !== organizationId) {
    res.status(403).json({ message: "You can only see your own organization's verification." });
    return;
  }
  const org = await getOrganization(organizationId);
  if (!org) {
    res.status(404).json({ message: "Organization not found." });
    return;
  }
  const docs = await db
    .select()
    .from(orgDocuments)
    .where(eq(orgDocuments.organizationId, organizationId))
    .orderBy(orgDocuments.uploadedAt);

  res.json({
    reviewStatus: org.reviewStatus,
    reviewNote: org.reviewNote,
    verificationTier: org.verificationTier,
    documents: docs.map(toPublicDocument),
  });
});

// Public profile — the compliance fields (Darpan/12A-80G/CSR-1) are
// deliberately public; that's the whole point of the Trust panel (spec
// Appendix A).
organizationsRouter.get("/organizations/:id", async (req, res) => {
  const organizationId = Number(req.params.id);
  if (!Number.isInteger(organizationId)) {
    res.status(400).json({ message: "Invalid organization id." });
    return;
  }

  const org = await getOrganization(organizationId);
  if (!org) {
    res.status(404).json({ message: "Organization not found." });
    return;
  }

  res.json({
    id: org.id,
    name: org.name,
    orgType: org.orgType,
    darpanId: org.darpanId,
    reg12a80g: org.reg12a80g,
    csr1Registered: org.csr1Registered,
    verificationTier: org.verificationTier,
    createdAt: org.createdAt.toISOString(),
  });
});

organizationsRouter.get("/organizations/:id/posts", async (req, res) => {
  const organizationId = Number(req.params.id);
  if (!Number.isInteger(organizationId)) {
    res.status(400).json({ message: "Invalid organization id." });
    return;
  }
  res.json(await postQueryService.listByOrganization(organizationId));
});

// Admin decision on a pending organization: approve (it becomes
// Document-Verified) or reject (the reason is shown to the org so it can
// fix its documents). A reason is required either way, and the decision
// and its audit-log row are saved in one transaction.
//
// This does NOT check Darpan/12A/80G against any real registry: it
// records that a human reviewed the uploaded papers.
organizationsRouter.post("/organizations/:id/review", requireDevAuth, async (req, res) => {
  const organizationId = Number(req.params.id);
  const { decision, reason } = req.body ?? {};
  if (!Number.isInteger(organizationId)) {
    res.status(400).json({ message: "Invalid organization id." });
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

  const updated = await db.transaction(async (tx) => {
    // Only a pending org can be decided on. Checking that inside the
    // UPDATE itself means two admins clicking at once can't both win.
    const [org] = await tx
      .update(organizations)
      .set(
        approve
          ? { reviewStatus: "approved", reviewNote: null, verificationTier: "document_verified" }
          : { reviewStatus: "rejected", reviewNote: why }
      )
      .where(and(eq(organizations.id, organizationId), eq(organizations.reviewStatus, "pending")))
      .returning({
        id: organizations.id,
        reviewStatus: organizations.reviewStatus,
        reviewNote: organizations.reviewNote,
        verificationTier: organizations.verificationTier,
      });
    if (!org) return null;

    await tx
      .update(orgDocuments)
      .set({ status: approve ? "approved" : "rejected", reviewNote: approve ? null : why })
      .where(and(eq(orgDocuments.organizationId, organizationId), eq(orgDocuments.status, "pending")));

    await logAdminAction(tx, req, {
      action: approve ? "org.approve" : "org.reject",
      targetType: "organization",
      targetId: organizationId,
      reason: why,
    });
    return org;
  });

  if (!updated) {
    const exists = await getOrganization(organizationId);
    res
      .status(exists ? 409 : 404)
      .json({ message: exists ? "This organization isn't waiting for review." : "Organization not found." });
    return;
  }
  // An approved org gets its payout (linked) account, ready to receive money.
  if (approve) {
    await payoutService.ensureAccount({ organizationId }).catch((err) =>
      console.error(`Creating the payout account for organization ${organizationId} failed; it will be retried on its first payout.`, err)
    );
  }
  res.json(updated);
});
