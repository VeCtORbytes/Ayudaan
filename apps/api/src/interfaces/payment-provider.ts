// spec section 8 — Open/Closed: new rails implement this interface;
// PaymentService never branches on which one it's holding (Liskov
// Substitution — every implementation must honor this same contract).
//
// The contract follows how hosted checkouts like Razorpay work:
//   1. createOrder(): the server asks the provider for an order.
//   2. The donor pays in the provider's checkout, in the browser.
//   3. The provider calls our webhook with the result. We check its
//      signature (verifyWebhookSignature), read it (parseWebhook), and
//      only then record the payment. The browser's word is never trusted.

export interface PaymentOrder {
  orderId: string;
  amountInPaise: number;
}

export type PaymentEvent =
  | { type: "captured"; orderId: string; paymentId: string; amountInPaise: number }
  | { type: "failed"; orderId: string; paymentId: string };

export interface PaymentProvider {
  /** Which checkout the web app opens: the simulated dialog, or Razorpay's. */
  readonly checkout: "mock" | "razorpay";
  /** The HTTP header the webhook's signature arrives in. */
  readonly signatureHeader: string;

  createOrder(params: { amountInPaise: number; receipt: string }): Promise<PaymentOrder>;

  /** True only if `signature` was made from exactly `rawBody` with our webhook secret. */
  verifyWebhookSignature(rawBody: string, signature: string): boolean;

  /** The payment result in a webhook body, or null for events we don't act on. */
  parseWebhook(rawBody: string): PaymentEvent | null;

  refund(paymentId: string): Promise<{ refunded: boolean }>;
}
