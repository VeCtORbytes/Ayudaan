import { createHash } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { db, type DbExecutor } from "../client.js";
import { ledgerEntries } from "../schema.js";
import type {
  ILedgerRepository,
  LedgerEntryInput,
  LedgerEntryRecord,
} from "../../interfaces/ledger-repository.js";

/**
 * JSON with object keys sorted at every level, so the same data always
 * gives the same string. Needed because Postgres stores jsonb with its own
 * key order: without sorting, a payload read back from the database would
 * hash differently from the one written.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
}

/**
 * The tamper-evidence hash of one ledger entry (spec section 9): sha256 of
 * the canonical JSON of everything the entry records, plus the previous
 * entry's hash. Changing any field of any entry breaks every hash after it.
 * Exported so anyone (tests, the verify page in BUILD-PLAN 5.1) can
 * recompute it from the stored rows.
 */
export function computeLedgerHash(entry: {
  kind: string;
  postId: number;
  donorUserId?: number | null;
  amount?: string | null;
  providerTransactionId?: string | null;
  payload?: Record<string, unknown> | null;
  prevHash: string | null;
}): string {
  const canonical = canonicalJson({
    kind: entry.kind,
    postId: entry.postId,
    donorUserId: entry.donorUserId ?? null,
    // Always "123.00", however the amount was written or read back.
    amount: entry.amount == null ? null : Number(entry.amount).toFixed(2),
    providerTransactionId: entry.providerTransactionId ?? null,
    payload: entry.payload ?? {},
    prevHash: entry.prevHash,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Concrete ILedgerRepository (spec section 8 — Dependency Inversion).
 * LedgerService depends on the interface, not on this class or on Drizzle
 * directly, so the backing store can change without touching
 * LedgerService.
 *
 * The chain is global across the whole table (ordered by id), not
 * fragmented per post — a single linear chain is what makes the ledger's
 * integrity a property of the entire audit log, not of each post in
 * isolation.
 */
export class DrizzleLedgerRepository implements ILedgerRepository {
  async append(entry: LedgerEntryInput, executor: DbExecutor = db): Promise<{ id: number; hash: string }> {
    // Inside a caller's transaction, append as part of it (the lock below
    // is then held until that transaction ends); otherwise use our own.
    const run = async (tx: DbExecutor) => {
      // One writer at a time: without this, two concurrent appends read the
      // same "last" hash and fork the chain. Released at commit/rollback.
      // ponytail: one global lock caps ledger writes at one-at-a-time; fine
      // until donations/sec is in the hundreds.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(1)`);

      const [last] = await tx
        .select({ hash: ledgerEntries.hash })
        .from(ledgerEntries)
        .orderBy(desc(ledgerEntries.id))
        .limit(1);

      const prevHash = last?.hash ?? null;
      const values = {
        kind: entry.kind,
        postId: entry.postId,
        donorUserId: entry.donorUserId ?? null,
        amount: entry.amount == null ? null : Number(entry.amount).toFixed(2),
        providerTransactionId: entry.providerTransactionId ?? null,
        payload: entry.payload ?? {},
      };
      const hash = computeLedgerHash({ ...values, prevHash });

      const [inserted] = await tx
        .insert(ledgerEntries)
        .values({ ...values, prevHash, hash })
        .returning({ id: ledgerEntries.id, hash: ledgerEntries.hash });

      return { id: inserted.id, hash: inserted.hash };
    };
    return executor === db ? db.transaction(run) : run(executor);
  }

  async getChainForPost(postId: number): Promise<LedgerEntryRecord[]> {
    return db
      .select({
        id: ledgerEntries.id,
        kind: ledgerEntries.kind,
        postId: ledgerEntries.postId,
        donorUserId: ledgerEntries.donorUserId,
        amount: ledgerEntries.amount,
        providerTransactionId: ledgerEntries.providerTransactionId,
        payload: ledgerEntries.payload,
        hash: ledgerEntries.hash,
        prevHash: ledgerEntries.prevHash,
        createdAt: ledgerEntries.createdAt,
      })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.postId, postId))
      .orderBy(ledgerEntries.id);
  }
}
