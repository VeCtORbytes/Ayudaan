import type { DbExecutor } from "../db/client.js";

export type LedgerKind = "donation" | "proof_approved" | "milestone_opened" | "payout" | "refund" | "grant_awarded";

export interface LedgerEntryInput {
  kind: LedgerKind;
  postId: number;
  donorUserId?: number | null; // donations only; null = anonymous
  amount?: string | null; // rupees; null for decisions
  // The provider's payment or transfer ID: makes the entry idempotent.
  providerTransactionId?: string | null;
  // Details of the entry, e.g. { milestoneId, documentHashes }.
  payload?: Record<string, unknown>;
}

export interface LedgerEntryRecord {
  id: number;
  kind: LedgerKind;
  postId: number;
  donorUserId: number | null;
  amount: string | null;
  providerTransactionId: string | null;
  payload: Record<string, unknown>;
  hash: string;
  prevHash: string | null;
  createdAt: Date;
}

// spec section 8 — Dependency Inversion: LedgerService depends on this,
// not on Drizzle/Postgres directly.
export interface ILedgerRepository {
  // Pass `tx` to make the append part of the caller's database
  // transaction, so it is saved together with the caller's other writes
  // or not at all.
  append(entry: LedgerEntryInput, tx?: DbExecutor): Promise<{ id: number; hash: string }>;
  getChainForPost(postId: number): Promise<LedgerEntryRecord[]>;
}
