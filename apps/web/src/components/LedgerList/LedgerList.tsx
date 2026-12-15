import { useState } from "react";
import type { PublicLedgerEntry } from "@ayudaan/shared-types";
import styles from "./LedgerList.module.css";

const rupees = (amount: string | null) => `₹${Number(amount ?? 0).toLocaleString("en-IN")}`;

function describe(entry: PublicLedgerEntry): string {
  const p = entry.payload;
  switch (entry.kind) {
    case "donation": {
      const what = p.purpose === "like" ? "Like" : p.purpose === "comment" ? "Comment" : "Donation";
      return `${what} of ${rupees(entry.amount)} from ${entry.donorDisplayName ?? "an anonymous donor"}`;
    }
    case "milestone_opened":
      return `Step ${p.seq} opened: ${p.title} (${rupees(entry.amount)})`;
    case "proof_approved": {
      const files = Array.isArray(p.documentHashes) ? p.documentHashes.length : 0;
      return `Proof for step ${p.seq} approved (${files} file${files === 1 ? "" : "s"})`;
    }
    case "payout":
      return `${rupees(entry.amount)} released to the recipient`;
    case "refund":
      return `${rupees(entry.amount)} refunded`;
    case "grant_awarded":
      return `Grant of ${rupees(entry.amount)} awarded`;
  }
}

/**
 * A post's slice of the public, hash-chained ledger: every donation,
 * decision and payout, oldest first. Each entry's hash covers the one
 * before it, so any change to past entries would show.
 */
export function LedgerList({ entries }: { entries: PublicLedgerEntry[] }) {
  const [open, setOpen] = useState(false);
  if (entries.length === 0) return null;

  return (
    <section className={styles.ledger}>
      <button type="button" className={styles.toggle} onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide" : "Public ledger"} ({entries.length} {entries.length === 1 ? "entry" : "entries"})
      </button>
      {open && (
        <ol className={styles.list}>
          {entries.map((e) => (
            <li key={e.id} className={styles.entry}>
              <span className={`${styles.kind} ${styles[e.kind]}`}>{describe(e)}</span>
              <span className={styles.meta}>
                {new Date(e.createdAt).toLocaleString()} ·{" "}
                <span className="mono" title={`hash ${e.hash}\nprevious ${e.prevHash ?? "none"}`}>
                  #{e.hash.slice(0, 10)}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
