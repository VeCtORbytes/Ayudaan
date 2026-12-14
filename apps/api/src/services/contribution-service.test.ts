import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { DrizzleLedgerRepository } from "../db/repositories/ledger-repository.js";
import { ledgerEntries, posts } from "../db/schema.js";
import type { PaymentProvider } from "../interfaces/payment-provider.js";
import { ContributionService } from "./contribution-service.js";
import { LedgerService } from "./ledger-service.js";
import { PaymentService } from "./payment-service.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

function createSpyPaymentProvider() {
  let chargeCalls = 0;
  const provider: PaymentProvider = {
    async charge() {
      chargeCalls += 1;
      return { providerTransactionId: `test_${randomUUID()}` };
    },
    async refund() {
      return { refunded: true };
    },
    verifyWebhookSignature() {
      return true;
    },
  };
  return {
    provider,
    getChargeCalls: () => chargeCalls,
  };
}

describe("ContributionService", () => {
  let testDb: TestDbContext;

  before(async () => {
    testDb = await setupTestDb();
  });

  beforeEach(async () => {
    await testDb.resetTables();
  });

  after(async () => {
    await testDb.close();
  });

  it("rejects donating to a missing post before charging payment (Step 1.4)", async () => {
    const { provider, getChargeCalls } = createSpyPaymentProvider();
    const service = new ContributionService(
      new PaymentService(provider),
      new LedgerService(new DrizzleLedgerRepository())
    );

    await assert.rejects(() => service.contribute(999999, null, 10000));
    assert.equal(getChargeCalls(), 0, "should validate post existence before charging payment");
  });

  it("rejects donating to a flagged post without writing to the ledger (Step 1.4)", async () => {
    const [flaggedPost] = await db
      .insert(posts)
      .values({
        title: "Suspicious campaign",
        description: "Flagged by moderation",
        requestedAmount: "10000.00",
        status: "flagged",
      })
      .returning();

    const { provider, getChargeCalls } = createSpyPaymentProvider();
    const service = new ContributionService(
      new PaymentService(provider),
      new LedgerService(new DrizzleLedgerRepository())
    );

    await assert.rejects(() => service.contribute(flaggedPost.id, null, 10000));
    assert.equal(getChargeCalls(), 0);

    const entries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.postId, flaggedPost.id));
    assert.equal(entries.length, 0);

    const [reloaded] = await db
      .select()
      .from(posts)
      .where(eq(posts.id, flaggedPost.id));
    assert.equal(Number(reloaded.raisedAmount), 0);
  });
});
