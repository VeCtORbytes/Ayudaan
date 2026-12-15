import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import type { PublicPost } from "@ayudaan/shared-types";
import { createApp } from "../app.js";
import { signDevToken, signIndividualToken } from "../auth/jwt.js";
import { db } from "../db/client.js";
import { adminActions, payoutAccounts, payouts, users } from "../db/schema.js";
import { MockPaymentProvider } from "../payments/mock-payment-provider.js";
import { paymentProvider } from "../providers.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

describe("escrow: held until the step opens, then released", () => {
  let testDb: TestDbContext;
  let server: Server;
  let baseUrl: string;
  const devToken = signDevToken({ email: "dev@example.com" });

  const call = (method: string, path: string, token: string | null, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function orgWithThreeStepPost() {
    const reg = await call("POST", "/org-register", null, {
      email: "ngo@example.org",
      password: "strong-password",
      organizationName: "Test NGO",
      orgType: "ngo",
    });
    const { token } = (await reg.json()) as { token: string };
    const created = await call("POST", "/posts", token, {
      title: "Classrooms",
      description: "Three stages",
      milestones: [
        { title: "Walls", amount: 30000 },
        { title: "Roof", amount: 30000 },
        { title: "Desks", amount: 30000 },
      ],
    });
    const { id } = (await created.json()) as { id: number };
    return { token, postId: id };
  }

  async function donateAndPay(postId: number, rupees: number) {
    const res = await call("POST", `/posts/${postId}/donate`, null, { amountInPaise: rupees * 100 });
    const { checkout } = (await res.json()) as { checkout: { orderId: string } };
    await call("POST", "/payments/mock/complete", null, { orderId: checkout.orderId, outcome: "paid" });
    return checkout.orderId;
  }

  async function proveAndApprove(postId: number, token: string, milestoneId: number) {
    const form = new FormData();
    form.append("file", new Blob(["photo"], { type: "image/jpeg" }), "proof.jpg");
    await fetch(`${baseUrl}/posts/${postId}/proof`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const res = await call("POST", `/milestones/${milestoneId}/review`, devToken, { decision: "approve", reason: "ok" });
    assert.equal(res.status, 200);
  }

  async function escrow(postId: number) {
    const list = (await (await call("GET", "/posts", null)).json()) as PublicPost[];
    const post = list.find((p) => p.id === postId)!;
    return post.milestones.map((m) => ({ id: m.id, held: m.held, released: m.released }));
  }

  const shape = async (postId: number) => (await escrow(postId)).map(({ held, released }) => [held, released]);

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

  it("releases step 1 right away, holds later steps until the step before is approved", async () => {
    const { token, postId } = await orgWithThreeStepPost();
    await donateAndPay(postId, 90000);
    assert.deepEqual(await shape(postId), [
      ["0.00", "30000.00"],
      ["30000.00", "0.00"],
      ["30000.00", "0.00"],
    ]);

    const [step1, step2] = await escrow(postId);
    await proveAndApprove(postId, token, step1.id);
    assert.deepEqual(await shape(postId), [
      ["0.00", "30000.00"],
      ["0.00", "30000.00"],
      ["30000.00", "0.00"],
    ], "step 2's money released once step 1 is approved");

    await proveAndApprove(postId, token, step2.id);
    assert.deepEqual(await shape(postId), [
      ["0.00", "30000.00"],
      ["0.00", "30000.00"],
      ["0.00", "30000.00"],
    ]);
  });

  it("splits a donation across the steps it fills", async () => {
    const { postId } = await orgWithThreeStepPost();
    await donateAndPay(postId, 45000);
    assert.deepEqual(await shape(postId), [
      ["0.00", "30000.00"],
      ["15000.00", "0.00"],
      ["0.00", "0.00"],
    ]);
  });

  it("a frozen account gets nothing released until it's unfrozen; both are audit-logged", async () => {
    const { token, postId } = await orgWithThreeStepPost();
    await donateAndPay(postId, 90000);
    const [account] = (await (await call("GET", "/payout-accounts", devToken)).json()) as Array<{ id: number; held: string; released: string }>;
    assert.equal(account.held, "60000.00");
    assert.equal(account.released, "30000.00");

    assert.equal((await call("POST", `/payout-accounts/${account.id}/freeze`, devToken, { reason: " " })).status, 400, "reason required");
    assert.equal((await call("POST", `/payout-accounts/${account.id}/freeze`, devToken, { reason: "Under investigation" })).status, 200);

    const [step1] = await escrow(postId);
    await proveAndApprove(postId, token, step1.id);
    assert.equal((await shape(postId))[1][0], "30000.00", "step 2 stays held while frozen");

    assert.equal((await call("POST", `/payout-accounts/${account.id}/unfreeze`, devToken, { reason: "Cleared" })).status, 200);
    assert.deepEqual((await shape(postId))[1], ["0.00", "30000.00"], "released on unfreeze");

    const log = await db.select().from(adminActions);
    assert.deepEqual(
      log.filter((a) => a.action.startsWith("payouts.")).map((a) => [a.action, a.reason]),
      [
        ["payouts.freeze", "Under investigation"],
        ["payouts.unfreeze", "Cleared"],
      ]
    );
  });

  it("a repeated payment webhook creates no extra payouts", async () => {
    const { postId } = await orgWithThreeStepPost();
    const res = await call("POST", `/posts/${postId}/donate`, null, { amountInPaise: 4_500_000 });
    const { checkout } = (await res.json()) as { checkout: { orderId: string } };
    const mock = paymentProvider as MockPaymentProvider;
    const { rawBody, signature } = mock.simulatePayment(checkout.orderId, 4_500_000, "paid");
    const send = () =>
      fetch(`${baseUrl}/webhooks/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [mock.signatureHeader]: signature },
        body: rawBody,
      });
    await Promise.all([send(), send(), send()]);
    assert.equal((await db.select().from(payouts)).length, 2, "one row per step filled, not per webhook");
  });

  it("approving an org creates its payout account; an individual's is created on first payout", async () => {
    const reg = await call("POST", "/org-register", null, {
      email: "new@ngo.org",
      password: "strong-password",
      organizationName: "New NGO",
      orgType: "ngo",
    });
    const { organization } = (await reg.json()) as { organization: { id: number } };
    await call("POST", `/organizations/${organization.id}/review`, devToken, { decision: "approve", reason: "ok" });
    assert.equal((await db.select().from(payoutAccounts)).length, 1);

    const [person] = await db.insert(users).values({ email: "p@example.com", passwordHash: "x" }).returning();
    const token = signIndividualToken({ userId: person.id });
    const created = await call("POST", "/posts", token, { title: "t", description: "d", milestones: [{ title: "All", amount: 1000 }] });
    const { id } = (await created.json()) as { id: number };
    await donateAndPay(id, 500);
    const accounts = await db.select().from(payoutAccounts);
    assert.equal(accounts.length, 2);
    assert.ok(accounts.some((a) => a.userId === person.id));
  });
});
