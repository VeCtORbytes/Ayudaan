import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { createApp } from "../app.js";
import { signDevToken } from "../auth/jwt.js";
import { db } from "../db/client.js";
import { adminActions } from "../db/schema.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

describe("admin review of organizations, with audit log", () => {
  let testDb: TestDbContext;
  let server: Server;
  let baseUrl: string;
  const devToken = signDevToken({ email: "dev@example.com" });

  const call = (method: string, path: string, token: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function signUpNgoWithDocument() {
    const res = await fetch(`${baseUrl}/org-register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@ngo.org",
        password: "strong-password",
        organizationName: "Test NGO",
        orgType: "ngo",
      }),
    });
    const { token, organization } = (await res.json()) as { token: string; organization: { id: number } };
    await uploadDoc(organization.id, token);
    return { token, orgId: organization.id };
  }

  function uploadDoc(orgId: number, token: string) {
    const form = new FormData();
    form.append("docType", "darpan");
    form.append("file", new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), "darpan.pdf");
    return fetch(`${baseUrl}/organizations/${orgId}/documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  }

  const pendingIds = async () =>
    ((await (await call("GET", "/organizations/pending", devToken)).json()) as Array<{ id: number }>).map((o) => o.id);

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

  it("approving verifies the org and writes one audit row", async () => {
    const { orgId } = await signUpNgoWithDocument();

    const res = await call("POST", `/organizations/${orgId}/review`, devToken, {
      decision: "approve",
      reason: "Darpan ID checked on the NGO Darpan portal",
    });
    assert.equal(res.status, 200);
    const org = (await res.json()) as { verificationTier: string; reviewStatus: string };
    assert.equal(org.verificationTier, "document_verified");
    assert.equal(org.reviewStatus, "approved");
    assert.deepEqual(await pendingIds(), [], "leaves the queue");

    const log = await db.select().from(adminActions);
    assert.equal(log.length, 1);
    assert.equal(log[0].action, "org.approve");
    assert.equal(log[0].actor, "dev@example.com");
    assert.equal(log[0].targetId, orgId);
    assert.equal(log[0].reason, "Darpan ID checked on the NGO Darpan portal");

    // Deciding again is refused, and logs nothing.
    const again = await call("POST", `/organizations/${orgId}/review`, devToken, { decision: "reject", reason: "x" });
    assert.equal(again.status, 409);
    assert.equal((await db.select().from(adminActions)).length, 1);
  });

  it("rejecting shows the reason to the org, and re-uploading puts it back in the queue", async () => {
    const { orgId, token } = await signUpNgoWithDocument();

    assert.equal(
      (await call("POST", `/organizations/${orgId}/review`, devToken, { decision: "reject", reason: "" })).status,
      400,
      "a reason is required"
    );
    const res = await call("POST", `/organizations/${orgId}/review`, devToken, {
      decision: "reject",
      reason: "Darpan certificate is blurry, please upload a clear scan",
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await pendingIds(), [], "rejected orgs leave the queue");

    const status = (await (await call("GET", `/organizations/${orgId}/verification`, token)).json()) as {
      reviewStatus: string;
      reviewNote: string;
      documents: Array<{ status: string }>;
    };
    assert.equal(status.reviewStatus, "rejected");
    assert.equal(status.reviewNote, "Darpan certificate is blurry, please upload a clear scan");
    assert.equal(status.documents[0].status, "rejected");

    assert.equal((await uploadDoc(orgId, token)).status, 201);
    assert.deepEqual(await pendingIds(), [orgId], "back in the queue after a new upload");

    const log = await db.select().from(adminActions);
    assert.deepEqual(log.map((r) => r.action), ["org.reject"]);
  });

  it("the audit log can't be edited or deleted", async () => {
    const { orgId } = await signUpNgoWithDocument();
    await call("POST", `/organizations/${orgId}/review`, devToken, { decision: "approve", reason: "ok" });

    // Drizzle wraps the database error; the database's own message is in `cause`.
    const blockedByTrigger = (err: unknown) => /append-only/.test(String((err as Error).cause));
    await assert.rejects(db.execute(sql`UPDATE admin_actions SET reason = 'changed'`), blockedByTrigger);
    await assert.rejects(db.execute(sql`DELETE FROM admin_actions`), blockedByTrigger);
    assert.equal((await db.select().from(adminActions))[0].reason, "ok");
  });

  it("only admins can review, and orgs only see their own status", async () => {
    const { orgId, token } = await signUpNgoWithDocument();
    assert.equal(
      (await call("POST", `/organizations/${orgId}/review`, token, { decision: "approve", reason: "me" })).status,
      401,
      "an org can't approve itself"
    );
    assert.equal((await call("GET", `/organizations/${orgId + 1}/verification`, token)).status, 403);
    assert.equal((await call("GET", "/admin-actions", token)).status, 401);
  });
});
