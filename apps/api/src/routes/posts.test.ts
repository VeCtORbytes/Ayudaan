import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../app.js";
import { db } from "../db/client.js";
import { posts } from "../db/schema.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

describe("POST /posts/:id/donate", () => {
  let testDb: TestDbContext;
  let server: Server;
  let baseUrl: string;

  const donate = (postId: number | string, body: string) =>
    fetch(`${baseUrl}/posts/${postId}/donate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(3000), // a hanging request fails the test
    });

  // Donate, then press Pay in the simulated checkout.
  async function donateAndPay(postId: number, amountInPaise: number) {
    const res = await donate(postId, JSON.stringify({ amountInPaise }));
    assert.equal(res.status, 201);
    const { checkout } = (await res.json()) as { checkout: { orderId: string } };
    const paid = await fetch(`${baseUrl}/payments/mock/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: checkout.orderId, outcome: "paid" }),
    });
    assert.equal(paid.status, 200);
  }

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
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await testDb.close();
  });

  it("answers errors instead of hanging (Step 1.2)", async () => {
    const missing = await donate(99999, JSON.stringify({ amountInPaise: 100 }));
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { message: string }).message, "Post not found.");

    const badJson = await donate(1, "{not json");
    assert.equal(badJson.status, 400);

    const [flagged] = await db
      .insert(posts)
      .values({ title: "t", description: "d", requestedAmount: "100.00", status: "flagged" })
      .returning();
    assert.equal((await donate(flagged.id, JSON.stringify({ amountInPaise: 100 }))).status, 409);

    assert.equal((await fetch(`${baseUrl}/health`)).status, 200, "server still up");
  });

  it("marks a post funded once donations reach the requested amount", async () => {
    const [post] = await db
      .insert(posts)
      .values({ title: "t", description: "d", requestedAmount: "100.00" })
      .returning();

    await donateAndPay(post.id, 6000);
    let [row] = await db.select().from(posts).where(eq(posts.id, post.id));
    assert.equal(row.status, "active");
    assert.equal(row.raisedAmount, "60.00");

    await donateAndPay(post.id, 4000);
    [row] = await db.select().from(posts).where(eq(posts.id, post.id));
    assert.equal(row.status, "funded");
    assert.equal(row.raisedAmount, "100.00");
  });
});
