import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import jwt from "jsonwebtoken";
import {
  signDevToken,
  signIndividualToken,
  signOrgToken,
  verifyDevToken,
  verifyIndividualToken,
  verifyOrgToken,
} from "./jwt.js";

describe("auth JWT helpers", () => {
  it("round-trips individual, org, and dev tokens with their typ discriminators", () => {
    const indToken = signIndividualToken({ userId: 42 });
    assert.deepEqual(verifyIndividualToken(indToken).userId, 42);
    assert.equal(verifyIndividualToken(indToken).typ, "individual");

    const orgToken = signOrgToken({ userId: 7, organizationId: 11, role: "admin" });
    const decodedOrg = verifyOrgToken(orgToken);
    assert.equal(decodedOrg.typ, "org");
    assert.equal(decodedOrg.userId, 7);
    assert.equal(decodedOrg.organizationId, 11);
    assert.equal(decodedOrg.role, "admin");

    const devToken = signDevToken({ email: "dev@example.com" });
    assert.equal(verifyDevToken(devToken).typ, "dev");
    assert.equal(verifyDevToken(devToken).email, "dev@example.com");
  });

  it("rejects cross-surface tokens even if signed with the target secret", () => {
    const spoofedAsIndividual = jwt.sign(
      { userId: 1, organizationId: 9, role: "admin", typ: "org" },
      process.env.JWT_SECRET!
    );
    assert.throws(() => verifyIndividualToken(spoofedAsIndividual), /Not a Default Login token/);

    const spoofedAsOrg = jwt.sign(
      { userId: 1, typ: "individual" },
      process.env.ORG_JWT_SECRET!
    );
    assert.throws(() => verifyOrgToken(spoofedAsOrg), /Not an Organizational Login token/);

    const spoofedAsDev = jwt.sign(
      { email: "dev@example.com", typ: "individual" },
      process.env.DEV_JWT_SECRET!
    );
    assert.throws(() => verifyDevToken(spoofedAsDev), /Not a Development\/Ops token/);
  });
});
