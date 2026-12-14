import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppShell } from "../../components/AppShell/AppShell";
import {
  devLogin,
  fetchAdminActions,
  fetchPendingMilestones,
  fetchPendingOrganizations,
  reviewMilestone,
  reviewOrganization,
  type AdminAction,
  type PendingMilestone,
  type PendingOrganization,
} from "../../lib/api";
import styles from "./Admin.module.css";

const DEV_TOKEN_KEY = "ayudaan_dev_token";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Deliberately does NOT use AuthContext/lib/auth's session storage — kept
 * entirely local to this page, consistent with dev-login being an
 * isolated, strippable module (spec section 9/13, docs/ARCHITECTURE.md).
 * This whole page is the manual-admin-approves stand-in for a real
 * Platform Staff role, which doesn't exist yet.
 */
export function Admin() {
  const [devToken, setDevToken] = useState<string | null>(() => sessionStorage.getItem(DEV_TOKEN_KEY));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [pending, setPending] = useState<PendingOrganization[] | null>(null);
  const [pendingSteps, setPendingSteps] = useState<PendingMilestone[]>([]);
  const [stepReasons, setStepReasons] = useState<Record<number, string>>({});
  const [decidingStepId, setDecidingStepId] = useState<number | null>(null);
  const [log, setLog] = useState<AdminAction[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [decidingId, setDecidingId] = useState<number | null>(null);

  const load = useCallback(async (token: string) => {
    try {
      const [orgs, steps, actions] = await Promise.all([
        fetchPendingOrganizations(token),
        fetchPendingMilestones(token),
        fetchAdminActions(token),
      ]);
      setPending(orgs);
      setPendingSteps(steps);
      setLog(actions);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorText(err));
    }
  }, []);

  useEffect(() => {
    if (devToken) load(devToken);
  }, [devToken, load]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const { token } = await devLogin(email, password);
      sessionStorage.setItem(DEV_TOKEN_KEY, token);
      setDevToken(token);
    } catch (err) {
      setLoginError(errorText(err));
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleDecision(orgId: number, decision: "approve" | "reject") {
    if (!devToken) return;
    setDecidingId(orgId);
    try {
      await reviewOrganization(orgId, decision, reasons[orgId] ?? "", devToken);
      setReasons({ ...reasons, [orgId]: "" });
      await load(devToken);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setDecidingId(null);
    }
  }

  async function handleStepDecision(milestoneId: number, decision: "approve" | "reject") {
    if (!devToken) return;
    setDecidingStepId(milestoneId);
    try {
      await reviewMilestone(milestoneId, decision, stepReasons[milestoneId] ?? "", devToken);
      setStepReasons({ ...stepReasons, [milestoneId]: "" });
      await load(devToken);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setDecidingStepId(null);
    }
  }

  function handleLogout() {
    sessionStorage.removeItem(DEV_TOKEN_KEY);
    setDevToken(null);
    setPending(null);
    setLog([]);
  }

  if (!devToken) {
    return (
      <AppShell>
        <div className={styles.loginWrap}>
          <h1>Admin</h1>
          <p className={styles.note}>
            Development/Ops login only — see <code className="mono">docs/spec/ayudaan-spec-v0.3.md</code> section 9.
            Not a real Platform Staff role yet.
          </p>
          <form className={styles.loginForm} onSubmit={handleLogin}>
            <input
              className={styles.input}
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              className={styles.input}
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {loginError && <span className={styles.error}>{loginError}</span>}
            <button type="submit" className={styles.submit} disabled={loggingIn}>
              {loggingIn ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className={styles.panel}>
        <header className={styles.header}>
          <h1>Organizations waiting for review</h1>
          <button type="button" className={styles.logoutButton} onClick={handleLogout}>
            Log out of Admin
          </button>
        </header>

        {loadError && <div className={styles.error}>{loadError}</div>}

        {pending && pending.length === 0 && <p className={styles.empty}>Nothing waiting for review.</p>}

        {pending && pending.length > 0 && (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Organization</th>
                <th>Darpan ID</th>
                <th>12A / 80G</th>
                <th>Documents</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((org) => {
                const reason = reasons[org.id] ?? "";
                const busy = decidingId === org.id;
                return (
                  <tr key={org.id}>
                    <td>{org.name}</td>
                    <td className="mono">{org.darpanId ?? "—"}</td>
                    <td className="mono">{org.reg12a80g ?? "—"}</td>
                    <td>
                      {org.documents.length === 0
                        ? "None yet"
                        : org.documents.map((d) => (
                            <div key={d.id}>
                              <a href={d.documentUrl} target="_blank" rel="noreferrer">
                                {d.docType.toUpperCase()}
                              </a>
                              {d.docNumber && <span className="mono"> · {d.docNumber}</span>}
                            </div>
                          ))}
                    </td>
                    <td>
                      <div className={styles.decision}>
                        <input
                          className={styles.input}
                          placeholder="Reason (required)"
                          value={reason}
                          onChange={(e) => setReasons({ ...reasons, [org.id]: e.target.value })}
                        />
                        <div className={styles.decisionButtons}>
                          <button
                            type="button"
                            className={styles.approveButton}
                            disabled={busy || !reason.trim()}
                            onClick={() => handleDecision(org.id, "approve")}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className={styles.rejectButton}
                            disabled={busy || !reason.trim()}
                            onClick={() => handleDecision(org.id, "reject")}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <h2>Step proofs waiting for review</h2>
        <p className={styles.note}>
          Approving a step opens the next one. Approving the last step completes the post.
        </p>
        {pendingSteps.length === 0 ? (
          <p className={styles.empty}>No proof waiting for review.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Post</th>
                <th>Step</th>
                <th>Proof</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {pendingSteps.map((step) => {
                const reason = stepReasons[step.id] ?? "";
                const busy = decidingStepId === step.id;
                return (
                  <tr key={step.id}>
                    <td>
                      {step.postTitle}
                      <div className={styles.note}>by {step.authorName}</div>
                    </td>
                    <td>
                      Step {step.seq} of {step.stepCount}: {step.title}
                      <div className="mono">₹{Number(step.amount).toLocaleString("en-IN")}</div>
                    </td>
                    <td>
                      {step.proofs.map((proof, i) => (
                        <div key={proof.id}>
                          <a href={proof.documentUrl} target="_blank" rel="noreferrer">
                            File {i + 1}
                          </a>
                        </div>
                      ))}
                    </td>
                    <td>
                      <div className={styles.decision}>
                        <input
                          className={styles.input}
                          placeholder="Reason (required)"
                          value={reason}
                          onChange={(e) => setStepReasons({ ...stepReasons, [step.id]: e.target.value })}
                        />
                        <div className={styles.decisionButtons}>
                          <button
                            type="button"
                            className={styles.approveButton}
                            disabled={busy || !reason.trim()}
                            onClick={() => handleStepDecision(step.id, "approve")}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className={styles.rejectButton}
                            disabled={busy || !reason.trim()}
                            onClick={() => handleStepDecision(step.id, "reject")}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <h2>Audit log</h2>
        <p className={styles.note}>Every admin decision, newest first. Entries can't be edited or deleted.</p>
        {log.length === 0 ? (
          <p className={styles.empty}>No admin actions yet.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>On</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {log.map((a) => (
                <tr key={a.id}>
                  <td>{new Date(a.createdAt).toLocaleString()}</td>
                  <td>{a.actor}</td>
                  <td className="mono">{a.action}</td>
                  <td>
                    {a.targetType} #{a.targetId}
                  </td>
                  <td>{a.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AppShell>
  );
}
