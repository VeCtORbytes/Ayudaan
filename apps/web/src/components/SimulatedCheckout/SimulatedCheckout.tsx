import { useEffect, useState } from "react";
import styles from "./SimulatedCheckout.module.css";

interface SimulatedCheckoutProps {
  postTitle: string;
  amountInPaise: number;
  onPay: () => Promise<void>;
  onFail: () => Promise<void>;
  onClose: () => void;
}

/**
 * Stands in for Razorpay's checkout while payments are mocked (ADR 0008).
 * Pay and Fail make the mock payment provider send the server a signed
 * webhook, exactly as Razorpay would after a real payment.
 */
export function SimulatedCheckout({ postTitle, amountInPaise, onPay, onFail, onClose }: SimulatedCheckoutProps) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.backdrop} onClick={() => !busy && onClose()}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-title"
        onClick={(e) => e.stopPropagation()}
      >
        <span className={styles.badge}>Test payment, no real money</span>
        <h2 id="checkout-title" className={styles.amount}>
          ₹{(amountInPaise / 100).toLocaleString("en-IN")}
        </h2>
        <p className={styles.for}>to “{postTitle}”</p>
        <p className={styles.note}>
          This simulates the payment page. Real payments (Razorpay) switch on when its keys are added.
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.pay} disabled={busy} onClick={() => run(onPay)} autoFocus>
            {busy ? "Processing…" : "Pay"}
          </button>
          <button type="button" className={styles.fail} disabled={busy} onClick={() => run(onFail)}>
            Fail
          </button>
        </div>
        <button type="button" className={styles.cancel} disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
