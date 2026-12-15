import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { db } from "../db/client.js";
import { DrizzleLedgerRepository } from "../db/repositories/ledger-repository.js";
import { donations, posts } from "../db/schema.js";
import { MockPaymentProvider } from "../payments/mock-payment-provider.js";
import { ContributionService } from "./contribution-service.js";
import { LedgerService } from "./ledger-service.js";
import { PaymentService } from "./payment-service.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

// A mock provider that counts the orders it's asked to create.
function countingProvider() {
  const provider = new MockPaymentProvider();
  let orders = 0;
  const createOrder = provider.createOrder.bind(provider);
  provider.createOrder = async (params) => {
    orders += 1;
    return createOrder(params);
  };
  return { provider, orders: () => orders };
}

describe("ContributionService.start", () => {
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

  const serviceWith = (provider: MockPaymentProvider) =>
    new ContributionService(new PaymentService(provider), new LedgerService(new DrizzleLedgerRepository()));

  it("rejects a missing or flagged post before creating a payment order (Step 1.4)", async () => {
    const { provider, orders } = countingProvider();
    const service = serviceWith(provider);
    const [flagged] = await db
      .insert(posts)
      .values({ title: "t", description: "d", requestedAmount: "100.00", status: "flagged" })
      .returning();

    await assert.rejects(service.start({ postId: 999999, donorUserId: null, amountInPaise: 10000, purpose: "donation" }));
    await assert.rejects(service.start({ postId: flagged.id, donorUserId: null, amountInPaise: 10000, purpose: "donation" }));
    assert.equal(orders(), 0, "no order created");
    assert.equal((await db.select().from(donations)).length, 0, "nothing saved");
  });

  it("rejects amounts under ₹1 or in fractions of a paisa", async () => {
    const { provider } = countingProvider();
    const service = serviceWith(provider);
    const [post] = await db.insert(posts).values({ title: "t", description: "d", requestedAmount: "100.00" }).returning();
    for (const amountInPaise of [0, 99, 150.5, -100]) {
      await assert.rejects(service.start({ postId: post.id, donorUserId: null, amountInPaise, purpose: "donation" }));
    }
  });

  it("saves a pending donation and creates an order", async () => {
    const { provider, orders } = countingProvider();
    const [post] = await db.insert(posts).values({ title: "t", description: "d", requestedAmount: "100.00" }).returning();
    const started = await serviceWith(provider).start({ postId: post.id, donorUserId: null, amountInPaise: 5000, purpose: "donation" });

    assert.equal(orders(), 1);
    const [row] = await db.select().from(donations);
    assert.equal(row.id, started.donationId);
    assert.equal(row.status, "pending");
    assert.equal(row.amount, "50.00");
    assert.equal(row.providerOrderId, started.orderId);
  });
});
