import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { asc, eq, sql } from "drizzle-orm";
import type { PublicLedgerEntry, PublicPost } from "@ayudaan/shared-types";
import { createApp } from "../app.js";
import { signDevToken, signIndividualToken } from "../auth/jwt.js";
import { db } from "../db/client.js";
import { canonicalJson, computeLedgerHash } from "../db/repositories/ledger-repository.js";
import { ledgerEntries, users } from "../db/schema.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

describe("canonical ledger hash", () => {
  it("sorts keys at every level, so key order never changes the hash", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
    const base = { kind: "proof_approved", postId: 1, prevHash: null };
    assert.equal(
      computeLedgerHash({ ...base, payload: { seq: 1, title: "Walls" } }),
      computeLedgerHash({ ...base, payload: { title: "Walls", seq: 1 } })
    );
  });

  it("formats amounts the same way however they're written", () => {
    const base = { kind: "donation", postId: 1, prevHash: null };
    assert.equal(computeLedgerHash({ ...base, amount: "100" }), computeLedgerHash({ ...base, amount: "100.00" }));
    assert.notEqual(computeLedgerHash({ ...base, amount: "100.00" }), computeLedgerHash({ ...base, amount: "100.01" }));
  });
});

describe("ledger: donations, decisions and payouts in one chain", () => {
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

  async function donateAndPay(postId: number, rupees: number) {
    const res = await call("POST", `/posts/${postId}/donate`, null, { amountInPaise: rupees * 100 });
    const { checkout } = (await res.json()) as { checkout: { orderId: string } };
    await call("POST", "/payments/mock/complete", null, { orderId: checkout.orderId, outcome: "paid" });
  }

  async function proveAndApprove(postId: number, token: string, milestoneId: number) {
    const form = new FormData();
    form.append("file", new Blob([`proof for ${milestoneId}`], { type: "image/jpeg" }), "proof.jpg");
    await fetch(`${baseUrl}/posts/${postId}/proof`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    await call("POST", `/milestones/${milestoneId}/review`, devToken, { decision: "approve", reason: "ok" });
  }

  async function verifyWholeChain() {
    const rows = await db.select().from(ledgerEntries).orderBy(asc(ledgerEntries.id));
    rows.forEach((row, i) => {
      assert.equal(row.prevHash, i === 0 ? null : rows[i - 1].hash, `entry ${row.id} links to the one before`);
      assert.equal(computeLedgerHash(row), row.hash, `entry ${row.id} (${row.kind}) recomputes to its stored hash`);
    });
    return rows;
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

  it("records the whole cycle in order, and every hash recomputes", async () => {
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
    const { id: postId } = (await created.json()) as { id: number };

    await donateAndPay(postId, 90000);
    const list = (await (await call("GET", "/posts", null)).json()) as PublicPost[];
    const steps = list.find((p) => p.id === postId)!.milestones;
    for (const step of steps) await proveAndApprove(postId, token, step.id);

    const ledger = (await (await call("GET", `/posts/${postId}/ledger`, null)).json()) as PublicLedgerEntry[];
    assert.deepEqual(
      ledger.map((e) => [e.kind, e.amount]),
      [
        ["milestone_opened", "30000.00"], // step 1 opens with the post
        ["donation", "90000.00"],
        ["payout", "30000.00"], // step 1's money released straight away
        ["proof_approved", null],
        ["milestone_opened", "30000.00"],
        ["payout", "30000.00"],
        ["proof_approved", null],
        ["milestone_opened", "30000.00"],
        ["payout", "30000.00"],
        ["proof_approved", null],
      ]
    );
    const approval = ledger.find((e) => e.kind === "proof_approved")!;
    assert.equal(approval.payload.seq, 1);
    assert.equal((approval.payload.documentHashes as string[]).length, 1, "the proof file's fingerprint is recorded");

    await verifyWholeChain();
  });

  it("detects a quietly edited entry", async () => {
    const [person] = await db.insert(users).values({ email: "p@example.com", passwordHash: "x" }).returning();
    const token = signIndividualToken({ userId: person.id });
    const created = await call("POST", "/posts", token, { title: "t", description: "d", milestones: [{ title: "All", amount: 1000 }] });
    const { id } = (await created.json()) as { id: number };
    await donateAndPay(id, 500);
    const rows = await verifyWholeChain();

    // Someone with database access changes a donation's amount...
    const donation = rows.find((r) => r.kind === "donation")!;
    await db.execute(sql`UPDATE ledger_entries SET amount = '5.00' WHERE id = ${donation.id}`);
    const [edited] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.id, donation.id));
    assert.notEqual(computeLedgerHash(edited), edited.hash, "...and its hash no longer matches");
  });

  it("donations received only counts money in, not payouts or decisions", async () => {
    const [person] = await db.insert(users).values({ email: "p@example.com", passwordHash: "x" }).returning();
    const token = signIndividualToken({ userId: person.id });
    const created = await call("POST", "/posts", token, { title: "t", description: "d", milestones: [{ title: "All", amount: 1000 }] });
    const { id } = (await created.json()) as { id: number };
    await donateAndPay(id, 500);

    const received = (await (await call("GET", `/users/${person.id}/donations-received`, null)).json()) as Array<{ amount: string }>;
    assert.deepEqual(received.map((r) => r.amount), ["500.00"]);
  });
});
