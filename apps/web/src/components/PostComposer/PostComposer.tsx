import { useState, type FormEvent } from "react";
import { useAuth } from "../../context/AuthContext";
import { createPost } from "../../lib/api";
import styles from "./PostComposer.module.css";

interface PostComposerProps {
  onCreated: () => void;
}

interface Step {
  title: string;
  amount: number;
}

const FIRST_STEP: Step = { title: "", amount: 1000 };
const MAX_STEPS = 10;

/**
 * Posting a need. The need is split into steps (milestones): money for
 * each step is released only after proof for the step before is approved.
 * The API enforces the rules (e.g. large requests need 2+ steps) and its
 * message is shown here if one is broken.
 */
export function PostComposer({ onCreated }: PostComposerProps) {
  const { isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [steps, setSteps] = useState<Step[]>([FIRST_STEP]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isAuthenticated) {
    return <div className={styles.prompt}>Log in to post a need.</div>;
  }

  if (!open) {
    return (
      <button type="button" className={styles.prompt} onClick={() => setOpen(true)}>
        What cause matters today?
      </button>
    );
  }

  const total = steps.reduce((sum, s) => sum + (Number.isFinite(s.amount) ? s.amount : 0), 0);

  const updateStep = (i: number, change: Partial<Step>) =>
    setSteps(steps.map((s, j) => (j === i ? { ...s, ...change } : s)));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await createPost({ title, description, category: category || undefined, milestones: steps });
      setTitle("");
      setDescription("");
      setCategory("");
      setSteps([FIRST_STEP]);
      setOpen(false);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <input
        className={styles.input}
        placeholder="Title — what do you need help with?"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
      />
      <textarea
        className={styles.textarea}
        placeholder="Describe the need in a few sentences."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
        required
      />
      <input
        className={styles.input}
        placeholder="Category (optional)"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
      />

      <fieldset className={styles.steps}>
        <legend className={styles.stepsLegend}>Steps</legend>
        <p className={styles.stepsHint}>
          Split the need into steps. Money for each step is released after you post proof that the step before it
          is done. Large requests need at least 2 steps.
        </p>
        {steps.map((step, i) => (
          <div key={i} className={styles.stepRow}>
            <span className={styles.stepNumber}>{i + 1}.</span>
            <input
              className={styles.input}
              placeholder={i === 0 ? "e.g. Buy materials" : "What happens in this step?"}
              value={step.title}
              onChange={(e) => updateStep(i, { title: e.target.value })}
              required
            />
            <label className={styles.amount}>
              ₹
              <input
                type="number"
                min={1}
                step="0.01"
                value={step.amount}
                onChange={(e) => updateStep(i, { amount: Number(e.target.value) })}
                aria-label={`Amount for step ${i + 1} in rupees`}
                required
              />
            </label>
            {steps.length > 1 && (
              <button
                type="button"
                className={styles.removeStep}
                onClick={() => setSteps(steps.filter((_, j) => j !== i))}
                aria-label={`Remove step ${i + 1}`}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <div className={styles.stepsFooter}>
          {steps.length < MAX_STEPS && (
            <button type="button" className={styles.addStep} onClick={() => setSteps([...steps, { title: "", amount: 1000 }])}>
              + Add a step
            </button>
          )}
          <span className="mono">Total: ₹{total.toLocaleString("en-IN")}</span>
        </div>
      </fieldset>

      {error && <span className={styles.error}>{error}</span>}

      <div className={styles.actions}>
        <button type="button" className={styles.cancel} onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button type="submit" className={styles.submit} disabled={submitting}>
          {submitting ? "Posting…" : "Post"}
        </button>
      </div>
    </form>
  );
}
