import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../app.js";
import { db } from "../db/client.js";
import { orgMemberships, users } from "../db/schema.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";
import { signDevToken } from "./jwt.js";

describe("organization sign-up and documents", () => {
  let testDb: TestDbContext;
  let server: Server;
  let baseUrl: string;

  const post = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const registerNgo = (overrides: Record<string, unknown> = {}) =>
    post("/org-register", {
      email: "priya@helpinghands.org",
      password: "strong-password",
      displayName: "Priya",
      organizationName: "Helping Hands",
      orgType: "ngo",
      darpanId: "TS/2024/0012345",
      ...overrides,
    });

  const uploadDoc = (orgId: number, token: string, docType = "darpan") => {
    const form = new FormData();
    form.append("docType", docType);
    form.append("docNumber", "TS/2024/0012345");
    form.append("file", new Blob(["%PDF-1.4 fake certificate"], { type: "application/pdf" }), "darpan.pdf");
    return fetch(`${baseUrl}/organizations/${orgId}/documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  };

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

  it("creates the account, the org and an admin membership, and logs in", async () => {
    const res = await registerNgo();
    assert.equal(res.status, 201);
    const body = (await res.json()) as { token: string; organization: { id: number; role: string } };
    assert.ok(body.token);
    assert.equal(body.organization.role, "admin");

    const [membership] = await db.select().from(orgMemberships);
    assert.equal(membership.organizationId, body.organization.id);
    assert.equal(membership.role, "admin");

    // The new admin can log in through the normal org login.
    const login = await post("/org-login", { email: "priya@helpinghands.org", password: "strong-password" });
    assert.equal(login.status, 200);
  });

  it("rejects bad input", async () => {
    assert.equal((await registerNgo({ password: "short" })).status, 400);
    assert.equal((await registerNgo({ orgType: "club" })).status, 400);
    assert.equal((await registerNgo({ organizationName: "  " })).status, 400);
    assert.equal((await registerNgo({ email: "not-an-email" })).status, 400);
  });

  it("reuses an existing account only with its correct password", async () => {
    await post("/register", { email: "priya@helpinghands.org", password: "strong-password" });

    assert.equal((await registerNgo({ password: "wrong-password" })).status, 409);
    assert.equal((await registerNgo()).status, 201);

    const accounts = await db.select().from(users).where(eq(users.email, "priya@helpinghands.org"));
    assert.equal(accounts.length, 1, "no duplicate account");
  });

  it("lets only that org's admin upload, and shows documents to the admin reviewer", async () => {
    const a = (await (await registerNgo()).json()) as { token: string; organization: { id: number } };
    const b = (await (
      await registerNgo({ email: "other@example.org", organizationName: "Other NGO" })
    ).json()) as { token: string; organization: { id: number } };

    assert.equal((await uploadDoc(a.organization.id, a.token)).status, 201);
    assert.equal((await uploadDoc(a.organization.id, b.token)).status, 403, "another org can't upload");
    assert.equal((await uploadDoc(a.organization.id, a.token, "passport")).status, 400, "unknown type");

    const pendingRes = await fetch(`${baseUrl}/organizations/pending`, {
      headers: { Authorization: `Bearer ${signDevToken({ email: "dev@example.com" })}` },
    });
    const pending = (await pendingRes.json()) as Array<{ id: number; documents: Array<{ docType: string }> }>;
    const orgA = pending.find((o) => o.id === a.organization.id);
    assert.ok(orgA, "new org is in the pending list");
    assert.deepEqual(orgA.documents.map((d) => d.docType), ["darpan"]);
  });
});
