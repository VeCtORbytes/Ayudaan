import type { RequestHandler } from "express";
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { donations } from "../db/schema.js";
import { DrizzleLedgerRepository } from "../db/repositories/ledger-repository.js";
import { HttpError } from "../http-error.js";
import { MockPaymentProvider } from "../payments/mock-payment-provider.js";
import { paymentProvider } from "../providers.js";
import { ContributionService } from "../services/contribution-service.js";
import { LedgerService } from "../services/ledger-service.js";
import { PaymentService } from "../services/payment-service.js";
import { settleQuietly } from "./payouts.js";

// One shared ContributionService for every route that takes money
// (donate, like, comment) and for the webhook that confirms payments.
export const contributionService = new ContributionService(
  new PaymentService(paymentProvider),
  new LedgerService(new DrizzleLedgerRepository())
);

/**
 * Verifies a webhook and applies it. The single path every payment result
 * takes. A confirmed payment's money then goes into escrow (and step 1's
 * is released straight away); that also runs for repeated webhooks, so a
 * settlement that failed earlier gets retried.
 */
async function handleWebhook(rawBody: string, signature: string | undefined) {
  const event = contributionService.paymentService.readWebhook(rawBody, signature);
  const result = event ? await contributionService.confirm(event) : null;
  if (result?.status === "confirmed") await settleQuietly(result.postId);
  return result;
}

/**
 * POST /webhooks/payments — the payment provider tells us a payment went
 * through or failed. Mounted in app.ts BEFORE the JSON body parser, with
 * express.raw(): the signature is computed over the exact bytes sent, so
 * the body must not be re-parsed first. Answers 200 for any correctly
 * signed event (even one that isn't ours) so the provider stops retrying.
 */
export const paymentWebhookHandler: RequestHandler = async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const signature = req.get(paymentProvider.signatureHeader);
  const result = await handleWebhook(rawBody, signature);
  res.json({ received: true, status: result?.status ?? null });
};

/**
 * Mock mode only: plays the payment provider. Signs a webhook for the
 * order and runs it through handleWebhook(), the same path a real
 * provider's webhook takes.
 */
export async function completeMockPayment(orderId: string, outcome: "paid" | "failed") {
  if (!(paymentProvider instanceof MockPaymentProvider)) {
    throw new HttpError(404, "Simulated payments are only available while payments are mocked.");
  }
  const [donation] = await db
    .select({ amount: donations.amount })
    .from(donations)
    .where(and(eq(donations.providerOrderId, orderId), eq(donations.status, "pending")))
    .limit(1);
  if (!donation) throw new HttpError(404, "No pending payment for this order.");

  const { rawBody, signature } = paymentProvider.simulatePayment(
    orderId,
    Math.round(Number(donation.amount) * 100),
    outcome
  );
  return handleWebhook(rawBody, signature);
}

export const paymentsRouter = Router();

// The simulated checkout's Pay / Fail buttons.
paymentsRouter.post("/payments/mock/complete", async (req, res) => {
  const { orderId, outcome } = req.body ?? {};
  if (typeof orderId !== "string" || (outcome !== "paid" && outcome !== "failed")) {
    res.status(400).json({ message: 'orderId and outcome ("paid" or "failed") are required.' });
    return;
  }
  const result = await completeMockPayment(orderId, outcome);
  res.json({ status: result?.status ?? null });
});
