import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import type { PublicPost } from "@ayudaan/shared-types";
import { createApp } from "../app.js";
import { signDevToken } from "../auth/jwt.js";
import { db } from "../db/client.js";
import { adminActions } from "../db/schema.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

describe("milestones: create, prove, review", () => {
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

  async function orgToken(email: string) {
    const res = await call("POST", "/org-register", null, {
      email,
      password: "strong-password",
      organizationName: `Org ${email}`,
      orgType: "ngo",
    });
    return ((await res.json()) as { token: string }).token;
  }

  const threeSteps = [
    { title: "Walls", amount: 30000 },
    { title: "Roof", amount: 30000 },
    { title: "Desks", amount: 30000 },
  ];

  async function createPost(token: string, milestones: unknown = threeSteps) {
    return call("POST", "/posts", token, { title: "Rebuild classrooms", description: "Three stages", milestones });
  }

  const uploadProof = (postId: number, token: string) => {
    const form = new FormData();
    form.append("file", new Blob(["photo"], { type: "image/jpeg" }), "proof.jpg");
    return fetch(`${baseUrl}/posts/${postId}/proof`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  };

  const review = (milestoneId: number, decision: string, reason = "checked") =>
    call("POST", `/milestones/${milestoneId}/review`, devToken, { decision, reason });

  async function getPost(postId: number) {
    const list = (await (await call("GET", "/posts", null)).json()) as PublicPost[];
    return list.find((p) => p.id === postId)!;
  }

  const statuses = async (postId: number) => (await getPost(postId)).milestones.map((m) => m.status);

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

  it("creates a post with its steps: first open, the rest locked, total = requested amount", async () => {
    const token = await orgToken("a@ngo.org");
    const res = await createPost(token);
    assert.equal(res.status, 201);
    const post = await getPost(((await res.json()) as { id: number }).id);
    assert.equal(post.requestedAmount, "90000.00");
    assert.deepEqual(post.milestones.map((m) => [m.seq, m.title, m.status]), [
      [1, "Walls", "open"],
      [2, "Roof", "locked"],
      [3, "Desks", "locked"],
    ]);
  });

  it("refuses posts without valid steps, or with a total that doesn't match", async () => {
    const token = await orgToken("a@ngo.org");
    assert.equal((await createPost(token, [])).status, 400);
    assert.equal((await createPost(token, [{ title: "All", amount: 90000 }])).status, 400, "needs 2+ steps");
    const mismatch = await call("POST", "/posts", token, {
      title: "t",
      description: "d",
      requestedAmount: 1000,
      milestones: [{ title: "a", amount: 999 }],
    });
    assert.equal(mismatch.status, 400);
  });

  it("donations fill steps in order", async () => {
    const token = await orgToken("a@ngo.org");
    const { id } = (await (await createPost(token)).json()) as { id: number };
    const donated = await call("POST", `/posts/${id}/donate`, null, { amountInPaise: 4_500_000 }); // ₹45,000
    const { checkout } = (await donated.json()) as { checkout: { orderId: string } };
    await call("POST", "/payments/mock/complete", null, { orderId: checkout.orderId, outcome: "paid" });
    assert.deepEqual((await getPost(id)).milestones.map((m) => m.raised), ["30000.00", "15000.00", "0.00"]);
  });

  it("goes from step 1 to step 3 through proof and review, then completes the post", async () => {
    const token = await orgToken("a@ngo.org");
    const { id } = (await (await createPost(token)).json()) as { id: number };
    const ids = (await getPost(id)).milestones.map((m) => m.id);

    // Step 1: proof, rejected with a reason, new proof, approved.
    assert.equal((await uploadProof(id, token)).status, 201);
    assert.deepEqual(await statuses(id), ["proof_submitted", "locked", "locked"]);
    assert.equal((await review(ids[0], "reject", "Photo is blurry")).status, 200);
    const rejected = (await getPost(id)).milestones[0];
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.reviewNote, "Photo is blurry");
    assert.equal((await uploadProof(id, token)).status, 201);
    assert.equal((await review(ids[0], "approve")).status, 200);
    assert.deepEqual(await statuses(id), ["approved", "open", "locked"]);

    // Steps 2 and 3.
    await uploadProof(id, token);
    await review(ids[1], "approve");
    assert.deepEqual(await statuses(id), ["approved", "approved", "open"]);
    await uploadProof(id, token);
    const last = (await (await review(ids[2], "approve")).json()) as { postCompleted: boolean };
    assert.equal(last.postCompleted, true);

    const done = await getPost(id);
    assert.equal(done.status, "closed", "a completed post stays visible, as closed");
    assert.deepEqual(done.milestones.map((m) => m.status), ["approved", "approved", "approved"]);
    assert.equal((await uploadProof(id, token)).status, 409, "nothing left to prove");

    const log = await db.select().from(adminActions);
    assert.deepEqual(log.map((r) => r.action), [
      "milestone.reject",
      "milestone.approve",
      "milestone.approve",
      "milestone.approve",
    ]);
  });

  it("only reviews steps waiting for review, only by admins, and only authors upload proof", async () => {
    const token = await orgToken("a@ngo.org");
    const other = await orgToken("b@ngo.org");
    const { id } = (await (await createPost(token)).json()) as { id: number };
    const [first] = (await getPost(id)).milestones;

    assert.equal((await review(first.id, "approve")).status, 409, "no proof yet");
    assert.equal((await uploadProof(id, other)).status, 403, "not the author");
    await uploadProof(id, token);
    assert.equal(
      (await call("POST", `/milestones/${first.id}/review`, token, { decision: "approve", reason: "me" })).status,
      401,
      "an org can't approve its own proof"
    );
    assert.equal((await review(first.id, "approve", " ")).status, 400, "reason required");

    const queue = (await (await call("GET", "/milestones/pending-review", devToken)).json()) as Array<{
      id: number;
      stepCount: number;
      proofs: unknown[];
    }>;
    assert.equal(queue.length, 1);
    assert.equal(queue[0].id, first.id);
    assert.equal(queue[0].stepCount, 3);
    assert.equal(queue[0].proofs.length, 1);
  });
});
