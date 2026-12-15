import { HttpError } from "../http-error.js";
import type { PaymentEvent, PaymentProvider } from "../interfaces/payment-provider.js";

// Single Responsibility (spec section 8): talking to the payment provider
// (orders, webhooks, refunds) only. Does not decide whether a payment is
// *allowed* or what it pays for — that belongs to ContributionService.
export class PaymentService {
  constructor(readonly provider: PaymentProvider) {}

  get checkout() {
    return this.provider.checkout;
  }

  createOrder(amountInPaise: number, receipt: string) {
    return this.provider.createOrder({ amountInPaise, receipt });
  }

  /**
   * Checks a webhook's signature and reads it. Throws 400 if the signature
   * is missing or wrong: nothing unsigned is ever acted on.
   */
  readWebhook(rawBody: string, signature: string | undefined): PaymentEvent | null {
    if (!signature || !this.provider.verifyWebhookSignature(rawBody, signature)) {
      throw new HttpError(400, "Invalid webhook signature.");
    }
    return this.provider.parseWebhook(rawBody);
  }

  refund(paymentId: string) {
    return this.provider.refund(paymentId);
  }
}
