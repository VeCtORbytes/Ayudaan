import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { PaymentEvent, PaymentOrder, PaymentProvider } from "../interfaces/payment-provider.js";

/**
 * Stands in for Razorpay until its keys are set (ADR 0008). It behaves
 * like the real thing: fake orders, and webhooks in Razorpay's shape,
 * HMAC-signed with a secret, so the app's signature check and webhook
 * handling run for real. simulatePayment() plays the part of the donor
 * paying (or failing) in the checkout.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly checkout = "mock" as const;
  readonly signatureHeader = "x-mock-signature";
  // New on every start: only this running server can sign mock webhooks.
  private readonly secret = randomBytes(32);

  async createOrder({ amountInPaise }: { amountInPaise: number; receipt: string }): Promise<PaymentOrder> {
    return { orderId: `order_mock_${randomUUID()}`, amountInPaise };
  }

  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const expected = Buffer.from(this.sign(rawBody), "hex");
    const given = Buffer.from(signature, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  parseWebhook(rawBody: string): PaymentEvent | null {
    const body = JSON.parse(rawBody);
    const payment = body?.payload?.payment?.entity;
    if (!payment?.order_id || !payment?.id) return null;
    if (body.event === "payment.captured") {
      return { type: "captured", orderId: payment.order_id, paymentId: payment.id, amountInPaise: payment.amount };
    }
    if (body.event === "payment.failed") {
      return { type: "failed", orderId: payment.order_id, paymentId: payment.id };
    }
    return null;
  }

  async refund(): Promise<{ refunded: boolean }> {
    return { refunded: true };
  }

  /** The signed webhook the "provider" would send after the donor pays or fails. */
  simulatePayment(orderId: string, amountInPaise: number, outcome: "paid" | "failed") {
    const rawBody = JSON.stringify({
      event: outcome === "paid" ? "payment.captured" : "payment.failed",
      payload: { payment: { entity: { id: `pay_mock_${randomUUID()}`, order_id: orderId, amount: amountInPaise } } },
    });
    return { rawBody, signature: this.sign(rawBody) };
  }

  private sign(rawBody: string): string {
    return createHmac("sha256", this.secret).update(rawBody).digest("hex");
  }
}
