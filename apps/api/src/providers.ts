import type { IDocumentStorage } from "./interfaces/document-storage.js";
import type { PaymentProvider } from "./interfaces/payment-provider.js";
import type { PayoutProvider } from "./interfaces/payout-provider.js";
import { MockPaymentProvider } from "./payments/mock-payment-provider.js";
import { MockPayoutProvider } from "./payments/mock-payout-provider.js";
import { LocalDiskStorage } from "./storage/local-disk-storage.js";

/**
 * The one place that decides which implementation of each external
 * service the app uses. Every service runs on a mock until its keys are
 * set in .env, so going live is filling in keys, not writing code.
 *
 * Adding a real adapter: pass `real` to pick() for that service. See the
 * "External services" table in docs/BUILD-PLAN.md for every key.
 */

export const mocksInUse: string[] = [];

function pick<T>(name: string, keys: string[], real: (() => T) | null, mock: () => T): T {
  const keysSet = keys.every((k) => process.env[k]?.trim());
  if (keysSet && real) return real();
  mocksInUse.push(
    keysSet ? `${name} (keys set, but the real adapter isn't built yet)` : `${name} (set ${keys.join(", ")})`
  );
  return mock();
}

// Real adapter: RazorpayProvider (BUILD-PLAN 6.1).
export const paymentProvider: PaymentProvider = pick(
  "payments",
  ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
  null,
  () => new MockPaymentProvider()
);

// Escrow and payouts. Real adapter: RazorpayRoutePayouts (BUILD-PLAN 6.2),
// same keys as payments, with Route activated on the Razorpay account.
export const payoutProvider: PayoutProvider = pick(
  "payouts",
  ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
  null,
  () => new MockPayoutProvider()
);

// Real adapter: R2Storage (BUILD-PLAN 6.3).
export const documentStorage: IDocumentStorage = pick(
  "file storage",
  ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL"],
  null,
  () => new LocalDiskStorage()
);

/**
 * A mock in production would accept fake payments or lose uploads, so
 * production refuses to start on mocks. ALLOW_MOCKS=true is for a public
 * demo deployment only.
 */
export function assertLiveReady(env: NodeJS.ProcessEnv = process.env, mocks: string[] = mocksInUse) {
  if (env.NODE_ENV === "production" && mocks.length > 0 && env.ALLOW_MOCKS !== "true") {
    throw new Error(
      `Refusing to start in production on mocks: ${mocks.join("; ")}. ` +
        "Insert the keys, or set ALLOW_MOCKS=true for a demo deployment."
    );
  }
}
