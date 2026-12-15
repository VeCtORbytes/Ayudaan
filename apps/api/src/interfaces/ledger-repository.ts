import type { DbExecutor } from "../db/client.js";

export interface LedgerEntryInput {
  postId: number;
  donorUserId: number | null;
  amount: string;
  providerTransactionId: string;
}

export interface LedgerEntryRecord {
  id: number;
  postId: number;
  donorUserId: number | null;
  amount: string;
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
