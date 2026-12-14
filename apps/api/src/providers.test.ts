import "./test-helpers/test-env.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertLiveReady } from "./providers.js";

describe("assertLiveReady", () => {
  const mocks = ["payments (set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET)"];

  it("refuses to start production on mocks", () => {
    assert.throws(() => assertLiveReady({ NODE_ENV: "production" }, mocks), /payments/);
  });

  it("allows mocks in development, in a demo deployment, or when nothing is mocked", () => {
    assertLiveReady({ NODE_ENV: "development" }, mocks);
    assertLiveReady({ NODE_ENV: "production", ALLOW_MOCKS: "true" }, mocks);
    assertLiveReady({ NODE_ENV: "production" }, []);
  });
});
