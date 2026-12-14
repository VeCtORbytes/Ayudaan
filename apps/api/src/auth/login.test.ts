import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app.js";
import { setupTestDb, type TestDbContext } from "../test-helpers/db.js";

describe("authentication login routes", () => {
  let testDb: TestDbContext;
  let server: Server;
  let baseUrl: string;

  before(async () => {
    testDb = await setupTestDb();
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  beforeEach(async () => {
    await testDb.resetTables();
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await testDb.close();
  });

  it("rejects login when given the wrong password and accepts the right password", async () => {
    const registerRes = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "donor@example.com",
        password: "right-password-123",
        displayName: "Test Donor",
      }),
    });
    assert.equal(registerRes.status, 201);

    const wrongRes = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "donor@example.com",
        password: "wrong-password",
      }),
    });
    assert.equal(wrongRes.status, 401);
    const wrongBody = (await wrongRes.json()) as { message: string };
    assert.equal(wrongBody.message, "Invalid email or password.");

    const okRes = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "donor@example.com",
        password: "right-password-123",
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { token?: string };
    assert.ok(okBody.token);
  });

  it("rejects org-login when given the wrong password", async () => {
    await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "org-admin@example.com",
        password: "org-password-123",
        displayName: "Org Admin",
      }),
    });

    const wrongOrgRes = await fetch(`${baseUrl}/org-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "org-admin@example.com",
        password: "wrong-password",
      }),
    });
    assert.equal(wrongOrgRes.status, 401);
    const body = (await wrongOrgRes.json()) as { message: string };
    assert.equal(body.message, "Invalid email or password.");
  });
});
