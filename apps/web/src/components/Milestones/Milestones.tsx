import type { MilestoneStatus, PublicMilestone } from "@ayudaan/shared-types";
import styles from "./Milestones.module.css";

const STATUS_LABEL: Record<MilestoneStatus, string> = {
  locked: "Locked",
  open: "In progress",
  proof_submitted: "Proof under review",
  rejected: "Proof not accepted",
  approved: "Done ✓",
};

const rupees = (amount: string) => `₹${Number(amount).toLocaleString("en-IN")}`;

/**
 * A post's steps, in order, with how much each has raised and where it is.
 * Donations fill the steps in order; each step's proof must be approved
 * before the next one opens.
 */
export function Milestones({ milestones }: { milestones: PublicMilestone[] }) {
  if (milestones.length === 0) return null;

  return (
    <ol className={styles.list}>
      {milestones.map((m) => {
        const percent = Math.min(100, Math.round((Number(m.raised) / Number(m.amount)) * 100));
        return (
          <li key={m.id} className={`${styles.step} ${styles[m.status]}`}>
            <div className={styles.row}>
              <span className={styles.title}>
                {m.seq}. {m.title}
              </span>
              <span className={styles.status}>{STATUS_LABEL[m.status]}</span>
            </div>
            <div className={styles.track} role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className={styles.fill} style={{ width: `${percent}%` }} />
            </div>
            <span className={`${styles.amounts} mono`}>
              {rupees(m.raised)} of {rupees(m.amount)}
            </span>
            {m.status === "rejected" && m.reviewNote && (
              <span className={styles.note}>Reason: {m.reviewNote}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
