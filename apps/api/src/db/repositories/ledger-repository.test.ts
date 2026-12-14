import "../../test-helpers/test-env.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { asc } from "drizzle-orm";
import { db } from "../client.js";
import { ledgerEntries, posts } from "../schema.js";
import { DrizzleLedgerRepository } from "./ledger-repository.js";
import { setupTestDb, type TestDbContext } from "../../test-helpers/db.js";

describe("DrizzleLedgerRepository", () => {
  let testDb: TestDbContext;
  const repo = new DrizzleLedgerRepository();

  before(async () => {
    testDb = await setupTestDb();
  });

  beforeEach(async () => {
    await testDb.resetTables();
  });

  after(async () => {
    await testDb.close();
  });

  it("links each sequential ledger entry's prevHash to the previous entry's hash", async () => {
    const [post] = await db
      .insert(posts)
      .values({
        title: "Clean water pump",
        description: "Install hand pump for village school",
        requestedAmount: "15000.00",
      })
      .returning();

    for (let i = 1; i <= 3; i++) {
      await repo.append({
        postId: post.id,
        donorUserId: null,
        amount: "500.00",
        providerTransactionId: `seq_tx_${i}`,
      });
    }

    const entries = await db.select().from(ledgerEntries).orderBy(asc(ledgerEntries.id));
    assert.equal(entries.length, 3);
    assert.equal(entries[0].prevHash, null);

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (i > 0) {
        assert.equal(entry.prevHash, entries[i - 1].hash);
      }
      const expectedHash = createHash("sha256")
        .update(
          JSON.stringify({
            postId: entry.postId,
            donorUserId: entry.donorUserId,
            amount: entry.amount,
            providerTransactionId: entry.providerTransactionId,
            prevHash: entry.prevHash,
          })
        )
        .digest("hex");
      assert.equal(entry.hash, expectedHash);
    }
  });

  it("produces one unbroken hash chain across 20 simultaneous donations (Step 1.3)", async () => {
    const [post] = await db
      .insert(posts)
      .values({
        title: "Flood relief kit",
        description: "Emergency supplies for 50 families",
        requestedAmount: "50000.00",
      })
      .returning();

    await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        repo.append({
          postId: post.id,
          donorUserId: null,
          amount: "100.00",
          providerTransactionId: `concurrent_tx_${idx}`,
        })
      )
    );

    const entries = await db.select().from(ledgerEntries).orderBy(asc(ledgerEntries.id));
    assert.equal(entries.length, 20);
    assert.equal(entries[0].prevHash, null);

    for (let i = 1; i < entries.length; i++) {
      assert.equal(
        entries[i].prevHash,
        entries[i - 1].hash,
        `Chain forked at entry index ${i} (id=${entries[i].id})`
      );
    }
  });
});
