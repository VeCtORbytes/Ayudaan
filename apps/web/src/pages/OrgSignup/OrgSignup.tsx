import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { AppShell } from "../../components/AppShell/AppShell";
import { useAuth } from "../../context/AuthContext";
import { fetchOrgVerification, uploadOrgDocument, type OrgDocumentType, type OrgVerification } from "../../lib/api";
import styles from "./OrgSignup.module.css";

const DOC_LABELS: Record<OrgDocumentType, string> = {
  darpan: "NGO Darpan registration",
  "12a": "12A certificate",
  "80g": "80G certificate",
  csr1: "CSR-1 registration",
  other: "Other",
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Self sign-up for NGOs and companies (BUILD-PLAN 2.1).
 * Step 1 creates the account and organization and logs in as its admin.
 * Step 2 uploads registration documents for the admin to review.
 */
export function OrgSignup() {
  const { session, registerOrg } = useAuth();
  const org = session?.type === "org" && session.organization.role === "admin" ? session.organization : null;

  return (
    <AppShell>
      <div className={styles.wrap}>
        <h1>{org ? "Verification & documents" : "Register your organization"}</h1>
        {org ? <DocumentsStep orgId={org.id} orgName={org.name} /> : <DetailsStep onSubmit={registerOrg} />}
      </div>
    </AppShell>
  );
}

function DetailsStep({ onSubmit }: { onSubmit: ReturnType<typeof useAuth>["registerOrg"] }) {
  const [form, setForm] = useState({
    organizationName: "",
    orgType: "ngo" as "ngo" | "company",
    displayName: "",
    email: "",
    password: "",
    darpanId: "",
    reg12a80g: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [field]: e.target.value });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(form); // on success the session changes and step 2 shows
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.card} onSubmit={handleSubmit}>
      <p className={styles.step}>Step 1 of 2 · Your organization</p>

      <label className={styles.label}>
        Organization name
        <input className={styles.input} value={form.organizationName} onChange={set("organizationName")} required />
      </label>

      <div className={styles.label}>
        Type
        <div className={styles.radioRow}>
          {(["ngo", "company"] as const).map((type) => (
            <label key={type} className={styles.radio}>
              <input type="radio" name="orgType" checked={form.orgType === type} onChange={() => setForm({ ...form, orgType: type })} />
              {type === "ngo" ? "NGO / nonprofit" : "Company (CSR donor)"}
            </label>
          ))}
        </div>
      </div>

      <label className={styles.label}>
        NGO Darpan ID <span className={styles.optional}>(optional)</span>
        <input className={styles.input} value={form.darpanId} onChange={set("darpanId")} placeholder="e.g. TS/2024/0012345" />
      </label>

      <label className={styles.label}>
        12A / 80G registration number <span className={styles.optional}>(optional)</span>
        <input className={styles.input} value={form.reg12a80g} onChange={set("reg12a80g")} />
      </label>

      <p className={styles.step}>Your admin account</p>

      <label className={styles.label}>
        Your name
        <input className={styles.input} value={form.displayName} onChange={set("displayName")} />
      </label>
      <label className={styles.label}>
        Email
        <input className={styles.input} type="email" value={form.email} onChange={set("email")} required />
      </label>
      <label className={styles.label}>
        Password <span className={styles.optional}>(at least 8 characters)</span>
        <input className={styles.input} type="password" minLength={8} value={form.password} onChange={set("password")} required />
      </label>
      <p className={styles.hint}>Already have a donor account with this email? Use its password and we'll link them.</p>

      {error && <span className={styles.error}>{error}</span>}
      <button type="submit" className={styles.submit} disabled={submitting}>
        {submitting ? "Creating…" : "Create organization"}
      </button>
    </form>
  );
}

function DocumentsStep({ orgId, orgName }: { orgId: number; orgName: string }) {
  const [docType, setDocType] = useState<OrgDocumentType>("darpan");
  const [docNumber, setDocNumber] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [verification, setVerification] = useState<OrgVerification | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [fileInputKey, setFileInputKey] = useState(0);

  const load = useCallback(async () => {
    try {
      setVerification(await fetchOrgVerification(orgId));
    } catch (err) {
      setError(errorText(err));
    }
  }, [orgId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      await uploadOrgDocument(orgId, docType, docNumber, file);
      setDocNumber("");
      setFile(null);
      setFileInputKey(fileInputKey + 1); // clears the file picker
      await load(); // a rejected org goes back to "waiting for review"
    } catch (err) {
      setError(errorText(err));
    } finally {
      setUploading(false);
    }
  }

  const documents = verification?.documents ?? [];

  return (
    <div className={styles.card}>
      <p className={styles.step}>Registration documents for {orgName}</p>

      {verification && <StatusBanner verification={verification} hasDocuments={documents.length > 0} />}

      {documents.length > 0 && (
        <ul className={styles.docList}>
          {documents.map((d) => (
            <li key={d.id} className={d.status === "rejected" ? styles.docRejected : undefined}>
              {d.status === "rejected" ? "✗" : "✓"} {DOC_LABELS[d.docType]}
              {d.docNumber && <span className="mono"> · {d.docNumber}</span>}
              {d.status === "rejected" && " (rejected)"}
            </li>
          ))}
        </ul>
      )}

      <form className={styles.uploadForm} onSubmit={handleUpload}>
        <label className={styles.label}>
          Document
          <select className={styles.input} value={docType} onChange={(e) => setDocType(e.target.value as OrgDocumentType)}>
            {Object.entries(DOC_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.label}>
          Number on the document <span className={styles.optional}>(optional)</span>
          <input className={styles.input} value={docNumber} onChange={(e) => setDocNumber(e.target.value)} />
        </label>
        <label className={styles.label}>
          File (PDF or photo, up to 10 MB)
          <input
            key={fileInputKey}
            type="file"
            accept="application/pdf,image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            required
          />
        </label>
        {error && <span className={styles.error}>{error}</span>}
        <button type="submit" className={styles.submit} disabled={uploading || !file}>
          {uploading ? "Uploading…" : "Upload document"}
        </button>
      </form>

      <Link to={`/organizations/${orgId}`} className={styles.done}>
        Go to my organization page →
      </Link>
    </div>
  );
}

function StatusBanner({ verification, hasDocuments }: { verification: OrgVerification; hasDocuments: boolean }) {
  if (verification.reviewStatus === "approved") {
    return <p className={styles.statusApproved}>✓ Verified. Your organization's documents have been approved.</p>;
  }
  if (verification.reviewStatus === "rejected") {
    return (
      <div className={styles.statusRejected}>
        <strong>Not approved yet.</strong> Reason from our team: “{verification.reviewNote}”
        <br />
        Upload corrected documents below and we'll review them again.
      </div>
    );
  }
  return (
    <p className={styles.hint}>
      {hasDocuments
        ? "Waiting for review. Our team will check your documents."
        : "Upload your Darpan, 12A and 80G papers (and CSR-1 if you have it). Our team reviews them before your organization shows as verified."}
    </p>
  );
}
