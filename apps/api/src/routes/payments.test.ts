import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../app.js";
import { signIndividualToken } from "../auth/jwt.js";
import { db } from "../db/client.js";
import { comments, donations, ledgerEntries, likes, posts, users } from "../db/schema.js";
import { MockPaymentProvider } from "../payments/mock-payment-provider.js";
import { paymentProvider } from "../providers.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

const mock = paymentProvider as MockPaymentProvider;

describe("payments: order → checkout → signed webhook", () => {
  let testDb: TestDbContext;
  let server: Server;
  let baseUrl: string;
  let postId: number;

  const json = (method: string, path: string, body?: unknown, token?: string) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function startDonation(amountInPaise: number) {
    const res = await json("POST", `/posts/${postId}/donate`, { amountInPaise });
    assert.equal(res.status, 201);
    return ((await res.json()) as { checkout: { provider: string; orderId: string } }).checkout;
  }

  const sendWebhook = (rawBody: string, signature: string) =>
    fetch(`${baseUrl}/webhooks/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [mock.signatureHeader]: signature },
      body: rawBody,
    });

  const raised = async () => (await db.select().from(posts).where(eq(posts.id, postId)))[0].raisedAmount;
  const ledgerCount = async () => (await db.select().from(ledgerEntries)).length;

  before(async () => {
    testDb = await setupTestDb();
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => {
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  beforeEach(async () => {
    await testDb.resetTables();
    const [post] = await db.insert(posts).values({ title: "t", description: "d", requestedAmount: "1000.00" }).returning();
    postId = post.id;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await testDb.close();
  });

  it("donate only creates a pending payment and tells the web app to open the simulated checkout", async () => {
    const checkout = await startDonation(10000);
    assert.equal(checkout.provider, "mock");
    assert.equal(await raised(), "0.00", "nothing counted yet");
    assert.equal(await ledgerCount(), 0);
    assert.equal((await db.select().from(donations))[0].status, "pending");
  });

  it("Pay confirms: adds to the total and writes a ledger entry; Fail records nothing", async () => {
    const paid = await startDonation(10000);
    assert.equal((await (await json("POST", "/payments/mock/complete", { orderId: paid.orderId, outcome: "paid" })).json() as { status: string }).status, "confirmed");
    assert.equal(await raised(), "100.00");
    assert.equal(await ledgerCount(), 1);

    const failed = await startDonation(5000);
    assert.equal((await (await json("POST", "/payments/mock/complete", { orderId: failed.orderId, outcome: "failed" })).json() as { status: string }).status, "failed");
    assert.equal(await raised(), "100.00", "unchanged");
    assert.equal(await ledgerCount(), 1, "no new ledger entry");

    const [failedRow] = await db.select().from(donations).where(eq(donations.providerOrderId, failed.orderId));
    assert.equal(failedRow.status, "failed");
  });

  it("the same webhook sent twice, even at the same moment, records once", async () => {
    const { orderId } = await startDonation(10000);
    const { rawBody, signature } = mock.simulatePayment(orderId, 10000, "paid");

    const [a, b] = await Promise.all([sendWebhook(rawBody, signature), sendWebhook(rawBody, signature)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal((await sendWebhook(rawBody, signature)).status, 200, "a late retry is fine too");

    assert.equal(await ledgerCount(), 1);
    assert.equal(await raised(), "100.00");
  });

  it("rejects a webhook with a wrong or missing signature, and records nothing", async () => {
    const { orderId } = await startDonation(10000);
    const { rawBody, signature } = mock.simulatePayment(orderId, 10000, "paid");
    const tampered = rawBody.replace('"amount":10000', '"amount":99999999');

    assert.equal((await sendWebhook(tampered, signature)).status, 400, "body changed after signing");
    assert.equal((await sendWebhook(rawBody, "00".repeat(32))).status, 400, "forged signature");
    const unsigned = await fetch(`${baseUrl}/webhooks/payments`, { method: "POST", body: rawBody });
    assert.equal(unsigned.status, 400, "no signature");
    assert.equal(await ledgerCount(), 0);
    assert.equal((await db.select().from(donations))[0].status, "pending");
  });

  it("treats a captured amount that doesn't match the order as failed", async () => {
    const { orderId } = await startDonation(10000);
    const { rawBody, signature } = mock.simulatePayment(orderId, 100, "paid");
    await sendWebhook(rawBody, signature);
    assert.equal((await db.select().from(donations))[0].status, "failed");
    assert.equal(await ledgerCount(), 0);
  });

  it("a ₹1 like or comment is a confirmed payment with its ledger entry", async () => {
    const [user] = await db.insert(users).values({ email: "d@example.com", passwordHash: "x" }).returning();
    const token = signIndividualToken({ userId: user.id });

    const like = await json("POST", `/posts/${postId}/like`, undefined, token);
    assert.equal(like.status, 201);
    assert.deepEqual(await like.json(), { liked: true, alreadyLiked: false });
    assert.deepEqual(await (await json("POST", `/posts/${postId}/like`, undefined, token)).json(), { liked: true, alreadyLiked: true });

    const comment = await json("POST", `/posts/${postId}/comments`, { body: "Great work!" }, token);
    assert.equal(comment.status, 201);
    assert.equal(((await comment.json()) as { body: string }).body, "Great work!");

    assert.equal((await db.select().from(likes)).length, 1);
    assert.equal((await db.select().from(comments)).length, 1);
    assert.equal(await ledgerCount(), 2, "one ₹1 entry each");
    assert.equal(await raised(), "2.00");
  });
});
