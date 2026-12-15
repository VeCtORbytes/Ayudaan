import { randomUUID } from "node:crypto";
import type { PayoutProvider } from "../interfaces/payout-provider.js";

/**
 * Stands in for Razorpay Route until its keys are set (ADR 0008). Returns
 * fake account and transfer IDs; the app records holds and releases in
 * its own payouts table either way, so escrow works end to end.
 */
export class MockPayoutProvider implements PayoutProvider {
  async createLinkedAccount(): Promise<{ accountId: string }> {
    return { accountId: `acc_mock_${randomUUID()}` };
  }

  async holdTransfer(): Promise<{ transferId: string }> {
    return { transferId: `trf_mock_${randomUUID()}` };
  }

  async releaseTransfer(): Promise<void> {}
}
