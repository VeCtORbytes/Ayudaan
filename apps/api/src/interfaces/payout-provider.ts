// spec section 8 — Open/Closed: escrow rails implement this interface.
// Modelled on Razorpay Route: money from a captured payment is sent to the
// recipient's "linked account" as a transfer that can be put on hold and
// released later. Freezing a recipient is Ayudaan's own policy (we simply
// don't release), so it isn't part of this contract.
export interface PayoutProvider {
  /** Creates the recipient's linked account. */
  createLinkedAccount(recipient: { name: string }): Promise<{ accountId: string }>;

  /** Moves part of a captured payment to a linked account, on hold. */
  holdTransfer(params: { paymentId: string; accountId: string; amountInPaise: number }): Promise<{ transferId: string }>;

  /** Releases a held transfer to the recipient. */
  releaseTransfer(transferId: string): Promise<void>;
}
