import {
  pgTable,
  serial,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  numeric,
  jsonb,
  pgEnum,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// --- Enums (mirror spec section 5 verification tiers, section 7 grants) ---

export const orgTypeEnum = pgEnum("org_type", ["ngo", "company"]);

export const verificationTierEnum = pgEnum("verification_tier", [
  "unverified",
  "community_verified",
  "id_verified",
  "document_verified",
  "csr_eligible",
  "anonymous_but_verified",
]);

export const orgRoleEnum = pgEnum("org_role", ["admin", "reviewer"]);

export const postStatusEnum = pgEnum("post_status", [
  "draft",
  "active",
  "funded",
  "closed",
  "flagged",
]);

// A post's money is requested in steps (milestones). Exactly one step is
// "current" at a time: open (being worked on), proof_submitted (proof
// uploaded, waiting for an admin), or rejected (proof not accepted, upload
// again). Approving it marks it approved and opens the next locked step.
export const milestoneStatusEnum = pgEnum("milestone_status", [
  "locked",
  "open",
  "proof_submitted",
  "approved",
  "rejected",
]);

export const donationPurposeEnum = pgEnum("donation_purpose", ["donation", "like", "comment"]);

export const donationStatusEnum = pgEnum("donation_status", ["pending", "confirmed", "failed"]);

// pending = waiting to be created at the payout provider; held = sitting
// in escrow; released = paid out to the recipient.
export const payoutStatusEnum = pgEnum("payout_status", ["pending", "held", "released"]);

// What a ledger entry records: money coming in (donation), a decision
// (proof_approved, milestone_opened, grant_awarded) or money going out
// (payout, refund).
export const ledgerKindEnum = pgEnum("ledger_kind", [
  "donation",
  "proof_approved",
  "milestone_opened",
  "payout",
  "refund",
  "grant_awarded",
]);

export const grantModeEnum = pgEnum("grant_mode", ["direct", "application"]);

export const orgDocumentTypeEnum = pgEnum("org_document_type", ["darpan", "12a", "80g", "csr1", "other"]);

export const orgDocumentStatusEnum = pgEnum("org_document_status", ["pending", "approved", "rejected"]);

// Where an organization is in the admin review: waiting, approved, or
// rejected (with the reason in reviewNote, shown to the org so it can fix
// its documents and upload again, which puts it back to pending).
export const orgReviewStatusEnum = pgEnum("org_review_status", ["pending", "approved", "rejected"]);

export const grantApplicationStatusEnum = pgEnum("grant_application_status", [
  "submitted",
  "approved",
  "rejected",
  "partially_funded",
]);

// --- Core tables ------------------------------------------------------

// Default Login surface (spec section 9) — individual users only.
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 255 }).unique(),
  phone: varchar("phone", { length: 32 }),
  displayName: varchar("display_name", { length: 255 }),
  passwordHash: text("password_hash").notNull(),
  verificationTier: verificationTierEnum("verification_tier")
    .notNull()
    .default("unverified"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Organizational Login surface (spec section 9) — NGOs and Companies.
export const organizations = pgTable("organizations", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  orgType: orgTypeEnum("org_type").notNull(),
  darpanId: varchar("darpan_id", { length: 64 }),
  reg12a80g: varchar("reg_12a_80g", { length: 64 }),
  csr1Registered: boolean("csr1_registered").notNull().default(false),
  verificationTier: verificationTierEnum("verification_tier")
    .notNull()
    .default("unverified"),
  reviewStatus: orgReviewStatusEnum("review_status").notNull().default("pending"),
  reviewNote: text("review_note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Registration papers an organization uploads when it signs up (Darpan,
// 12A, 80G, CSR-1), reviewed by an admin before the org is verified.
// documentHash is the sha256 of the file bytes, so a swapped file is
// detectable.
export const orgDocuments = pgTable("org_documents", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizations.id),
  docType: orgDocumentTypeEnum("doc_type").notNull(),
  docNumber: varchar("doc_number", { length: 64 }),
  documentUrl: text("document_url").notNull(),
  documentHash: varchar("document_hash", { length: 64 }).notNull(),
  status: orgDocumentStatusEnum("status").notNull().default("pending"),
  reviewNote: text("review_note"),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
});

// Scoped role within one organization — Reviewer vs Org Admin (spec
// section 7, section 8 Interface Segregation). Role is resolved here,
// AFTER auth, not by which login endpoint was used.
export const orgMemberships = pgTable("org_memberships", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizations.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  role: orgRoleEnum("role").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const posts = pgTable("posts", {
  id: serial("id").primaryKey(),
  authorUserId: integer("author_user_id").references(() => users.id),
  authorOrganizationId: integer("author_organization_id").references(
    () => organizations.id
  ),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  category: varchar("category", { length: 64 }),
  requestedAmount: numeric("requested_amount", {
    precision: 14,
    scale: 2,
  }).notNull(),
  raisedAmount: numeric("raised_amount", { precision: 14, scale: 2 })
    .notNull()
    .default("0"),
  status: postStatusEnum("status").notNull().default("active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Append-only. See spec section 9 — the DB role used by LedgerService for
// writes should have INSERT only on this table (no UPDATE/DELETE grant).
// One hash chain across the whole table records every donation, decision
// and disbursement (see DrizzleLedgerRepository for the hash).
export const ledgerEntries = pgTable("ledger_entries", {
  id: serial("id").primaryKey(),
  kind: ledgerKindEnum("kind").notNull().default("donation"),
  postId: integer("post_id")
    .notNull()
    .references(() => posts.id),
  donorUserId: integer("donor_user_id").references(() => users.id), // donations only; null = anonymous
  amount: numeric("amount", { precision: 14, scale: 2 }), // null for decisions
  // The provider's payment or transfer ID: an idempotency key, so a retried
  // webhook or settlement can't record the same money twice.
  providerTransactionId: varchar("provider_transaction_id", { length: 255 }).unique(),
  // Details of the entry, e.g. which step was approved and its proof's
  // document hashes. Part of the hash.
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  prevHash: varchar("prev_hash", { length: 64 }),
  hash: varchar("hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// The steps of a post, in order (seq 1, 2, 3...). Their amounts add up to
// the post's requestedAmount. How much each step has raised isn't stored:
// donations fill steps in order, so it's worked out from the post's
// raisedAmount (see services/milestones.ts).
export const milestones = pgTable(
  "milestones",
  {
    id: serial("id").primaryKey(),
    postId: integer("post_id")
      .notNull()
      .references(() => posts.id),
    seq: integer("seq").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    status: milestoneStatusEnum("status").notNull().default("locked"),
    reviewNote: text("review_note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    onePerSeq: uniqueIndex("milestones_post_seq_unique").on(table.postId, table.seq),
  })
);

// Every payment someone starts: a donation, or the ₹1 behind a like or a
// comment. It is "pending" until the payment provider's webhook says the
// payment went through (confirmed, with its ledger entry) or didn't
// (failed). Only confirmed payments count anywhere.
export const donations = pgTable("donations", {
  id: serial("id").primaryKey(),
  postId: integer("post_id")
    .notNull()
    .references(() => posts.id),
  donorUserId: integer("donor_user_id").references(() => users.id), // null = anonymous
  purpose: donationPurposeEnum("purpose").notNull().default("donation"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  // The comment to publish once a comment's ₹1 is paid.
  commentBody: text("comment_body"),
  providerOrderId: varchar("provider_order_id", { length: 255 }).notNull().unique(),
  // Set by the webhook; unique, so the same payment can't be recorded twice.
  providerPaymentId: varchar("provider_payment_id", { length: 255 }).unique(),
  status: donationStatusEnum("status").notNull().default("pending"),
  ledgerEntryId: integer("ledger_entry_id").references(() => ledgerEntries.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  confirmedAt: timestamp("confirmed_at"),
});

export const proofOfUse = pgTable("proof_of_use", {
  id: serial("id").primaryKey(),
  postId: integer("post_id")
    .notNull()
    .references(() => posts.id),
  // Which step this proof is for.
  milestoneId: integer("milestone_id")
    .notNull()
    .references(() => milestones.id),
  documentUrl: text("document_url").notNull(),
  documentHash: varchar("document_hash", { length: 64 }).notNull(),
  verifiedByCommunity: boolean("verified_by_community").notNull().default(false),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
});

export const grants = pgTable("grants", {
  id: serial("id").primaryKey(),
  companyOrganizationId: integer("company_organization_id")
    .notNull()
    .references(() => organizations.id),
  mode: grantModeEnum("mode").notNull(),
  criteria: jsonb("criteria"),
  budget: numeric("budget", { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const grantApplications = pgTable("grant_applications", {
  id: serial("id").primaryKey(),
  grantId: integer("grant_id")
    .notNull()
    .references(() => grants.id),
  // Must hold the csr_eligible tier — enforced in GrantService (spec
  // section 5), not as a DB constraint, since tier is itself mutable state.
  applicantOrganizationId: integer("applicant_organization_id")
    .notNull()
    .references(() => organizations.id),
  status: grantApplicationStatusEnum("status").notNull().default("submitted"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// "₹1 to interact" (spec section 4.3) made real: a like is a ₹1
// micro-donation, one per (post, user) — can't be un-given once made,
// consistent with it being a real ledger entry, not a toggleable social
// reaction. ledgerEntryId makes the connection auditable.
export const likes = pgTable(
  "likes",
  {
    id: serial("id").primaryKey(),
    postId: integer("post_id")
      .notNull()
      .references(() => posts.id),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    ledgerEntryId: integer("ledger_entry_id").references(() => ledgerEntries.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    onePerPostPerUser: uniqueIndex("likes_post_user_unique").on(table.postId, table.userId),
  })
);

// Same "₹1 to interact" mechanic as likes — a comment is also a ₹1
// micro-donation (spec section 4.3), not a free-form free action.
export const comments = pgTable("comments", {
  id: serial("id").primaryKey(),
  postId: integer("post_id")
    .notNull()
    .references(() => posts.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  ledgerEntryId: integer("ledger_entry_id").references(() => ledgerEntries.id),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Audit trail for Community-Verified vouching (spec section 5) — an org
// vouches for an individual, promoting unverified -> community_verified.
// Kept as its own table (not just a boolean flip) so there's a record of
// who vouched for whom, consistent with the platform's whole
// audit-everything ethos.
export const vouches = pgTable("vouches", {
  id: serial("id").primaryKey(),
  voucherOrganizationId: integer("voucher_organization_id")
    .notNull()
    .references(() => organizations.id),
  vouchedUserId: integer("vouched_user_id")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// One row per scheduled Polygon anchor batch (spec section 9 —
// ChainAnchorService).
export const chainAnchors = pgTable("chain_anchors", {
  id: serial("id").primaryKey(),
  merkleRoot: varchar("merkle_root", { length: 66 }).notNull(),
  txHash: varchar("tx_hash", { length: 66 }),
  batchStartLedgerId: integer("batch_start_ledger_id").notNull(),
  batchEndLedgerId: integer("batch_end_ledger_id").notNull(),
  anchoredAt: timestamp("anchored_at"),
});

// Who did what, when and why, for every admin action (spec section 9:
// verification changes, payout freezes and overrides are logged with
// actor, timestamp and reason). Append-only: the migration adds a trigger
// that rejects UPDATE and DELETE. Write only through logAdminAction().
export const adminActions = pgTable("admin_actions", {
  id: serial("id").primaryKey(),
  // "dev" = the env-file admin login today; "staff" once BUILD-PLAN 2.10
  // adds real staff accounts.
  actorType: varchar("actor_type", { length: 16 }).notNull(),
  actor: varchar("actor", { length: 255 }).notNull(),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("target_type", { length: 32 }).notNull(),
  targetId: integer("target_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Where a post's author (an organization or an individual) receives money:
// a "linked account" at the payout provider (Razorpay Route). Staff can
// freeze it, which stops all releases to it until it's unfrozen.
export const payoutAccounts = pgTable("payout_accounts", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .unique()
    .references(() => organizations.id),
  userId: integer("user_id")
    .unique()
    .references(() => users.id),
  providerAccountId: varchar("provider_account_id", { length: 255 }).notNull().unique(),
  frozen: boolean("frozen").notNull().default(false),
  frozenReason: text("frozen_reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Escrow: each confirmed donation is split across the steps it fills
// (one row per step), held, and released to the recipient once that step
// is open. Step 1's money is released right away; later steps' money waits
// for the previous step's proof to be approved.
export const payouts = pgTable("payouts", {
  id: serial("id").primaryKey(),
  donationId: integer("donation_id")
    .notNull()
    .references(() => donations.id),
  milestoneId: integer("milestone_id")
    .notNull()
    .references(() => milestones.id),
  // Set when the transfer is created at the provider.
  payoutAccountId: integer("payout_account_id").references(() => payoutAccounts.id),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  status: payoutStatusEnum("status").notNull().default("pending"),
  providerTransferId: varchar("provider_transfer_id", { length: 255 }).unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  releasedAt: timestamp("released_at"),
});
