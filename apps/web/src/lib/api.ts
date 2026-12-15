import type {
  LikeStatus,
  OrgRole,
  PostComment,
  ProofEntry,
  PublicLedgerEntry,
  PublicPost,
  VerificationTier,
} from "@ayudaan/shared-types";
import { getToken } from "./auth";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

function authHeaders(): HeadersInit {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.message === "string" ? body.message : fallback;
  } catch {
    return fallback;
  }
}

// --- Posts / ledger / donations ------------------------------------

export async function fetchPosts(): Promise<PublicPost[]> {
  const res = await fetch(`${API_URL}/posts`);
  if (!res.ok) throw new Error(`GET /posts failed: ${res.status}`);
  return res.json();
}

export async function fetchLedger(postId: number): Promise<PublicLedgerEntry[]> {
  const res = await fetch(`${API_URL}/posts/${postId}/ledger`);
  if (!res.ok) throw new Error(`GET /posts/${postId}/ledger failed: ${res.status}`);
  return res.json();
}

export interface Checkout {
  // "mock" = open the simulated checkout; "razorpay" = Razorpay's (BUILD-PLAN 6.1).
  provider: "mock" | "razorpay";
  orderId: string;
  amountInPaise: number;
}

// Starts a donation. Nothing is recorded until the payment is completed in
// the checkout this returns.
export async function donate(postId: number, amountInPaise: number): Promise<{ donationId: number; checkout: Checkout }> {
  const res = await fetch(`${API_URL}/posts/${postId}/donate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ amountInPaise }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /posts/${postId}/donate failed: ${res.status}`));
  return res.json();
}

// The simulated checkout's Pay / Fail buttons (only while payments are mocked).
export async function completeMockPayment(
  orderId: string,
  outcome: "paid" | "failed"
): Promise<{ status: "confirmed" | "failed" | null }> {
  const res = await fetch(`${API_URL}/payments/mock/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, outcome }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Payment failed: ${res.status}`));
  return res.json();
}

export interface CreatePostInput {
  title: string;
  description: string;
  category?: string;
  // The need, split into steps; the amount requested is their total.
  milestones: Array<{ title: string; amount: number }>;
}

export async function createPost(input: CreatePostInput): Promise<{ id: number }> {
  const res = await fetch(`${API_URL}/posts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /posts failed: ${res.status}`));
  return res.json();
}

// --- Proof of work ---------------------------------------------------

export async function fetchProof(postId: number): Promise<ProofEntry[]> {
  const res = await fetch(`${API_URL}/posts/${postId}/proof`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /posts/${postId}/proof failed: ${res.status}`));
  return res.json();
}

export async function uploadProof(postId: number, file: File): Promise<ProofEntry> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(`${API_URL}/posts/${postId}/proof`, {
    method: "POST",
    headers: { ...authHeaders() },
    body: formData,
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /posts/${postId}/proof failed: ${res.status}`));
  return res.json();
}

export async function verifyProof(
  postId: number,
  proofId: number
): Promise<{ id: number; verifiedByCommunity: boolean }> {
  const res = await fetch(`${API_URL}/posts/${postId}/proof/${proofId}/verify`, {
    method: "POST",
    headers: { ...authHeaders() },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST verify failed: ${res.status}`));
  return res.json();
}

export async function flagPost(postId: number): Promise<{ id: number; status: string }> {
  const res = await fetch(`${API_URL}/posts/${postId}/flag`, {
    method: "POST",
    headers: { ...authHeaders() },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /posts/${postId}/flag failed: ${res.status}`));
  return res.json();
}

// --- Likes / comments ("₹1 to interact", spec section 4.3) -----------

export async function fetchLikeStatus(postId: number): Promise<LikeStatus> {
  const res = await fetch(`${API_URL}/posts/${postId}/likes`, { headers: { ...authHeaders() } });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /posts/${postId}/likes failed: ${res.status}`));
  return res.json();
}

export async function likePost(postId: number): Promise<{ liked: boolean; alreadyLiked: boolean }> {
  const res = await fetch(`${API_URL}/posts/${postId}/like`, {
    method: "POST",
    headers: { ...authHeaders() },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /posts/${postId}/like failed: ${res.status}`));
  return res.json();
}

export async function fetchComments(postId: number): Promise<PostComment[]> {
  const res = await fetch(`${API_URL}/posts/${postId}/comments`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /posts/${postId}/comments failed: ${res.status}`));
  return res.json();
}

export async function postComment(postId: number, body: string): Promise<PostComment> {
  const res = await fetch(`${API_URL}/posts/${postId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /posts/${postId}/comments failed: ${res.status}`));
  return res.json();
}

// --- Default Login (individuals) --------------------------------------

export interface AuthedUser {
  id: number;
  displayName: string | null;
  verificationTier: VerificationTier;
}

export async function register(
  email: string,
  password: string,
  displayName?: string
): Promise<{ token: string; user: AuthedUser }> {
  const res = await fetch(`${API_URL}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, displayName }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /register failed: ${res.status}`));
  return res.json();
}

export async function login(email: string, password: string): Promise<{ token: string; user: AuthedUser }> {
  const res = await fetch(`${API_URL}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /login failed: ${res.status}`));
  return res.json();
}

// --- Organizational Login ----------------------------------------------

export interface AuthedOrganization {
  id: number;
  name: string;
  role: OrgRole;
}

export interface OrgOption {
  id: number;
  name: string;
  role: OrgRole;
}

export type LoginOrgResult =
  | { kind: "success"; token: string; organization: AuthedOrganization }
  | { kind: "needsSelection"; options: OrgOption[] };

export async function loginOrg(
  email: string,
  password: string,
  organizationId?: number
): Promise<LoginOrgResult> {
  const res = await fetch(`${API_URL}/org-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, organizationId }),
  });

  if (res.status === 300) {
    const body = await res.json();
    return { kind: "needsSelection", options: body.organizations };
  }
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /org-login failed: ${res.status}`));

  const body = await res.json();
  return { kind: "success", token: body.token, organization: body.organization };
}

export interface RegisterOrgInput {
  email: string;
  password: string;
  displayName?: string;
  organizationName: string;
  orgType: "ngo" | "company";
  darpanId?: string;
  reg12a80g?: string;
}

export async function registerOrg(
  input: RegisterOrgInput
): Promise<{ token: string; organization: AuthedOrganization }> {
  const res = await fetch(`${API_URL}/org-register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /org-register failed: ${res.status}`));
  return res.json();
}

export type OrgDocumentType = "darpan" | "12a" | "80g" | "csr1" | "other";

export interface OrgDocument {
  id: number;
  organizationId: number;
  docType: OrgDocumentType;
  docNumber: string | null;
  documentUrl: string;
  documentHash: string;
  status: "pending" | "approved" | "rejected";
  reviewNote: string | null;
  uploadedAt: string;
}

export async function uploadOrgDocument(
  orgId: number,
  docType: OrgDocumentType,
  docNumber: string,
  file: File
): Promise<OrgDocument> {
  const form = new FormData();
  form.append("docType", docType);
  if (docNumber) form.append("docNumber", docNumber);
  form.append("file", file);
  const res = await fetch(`${API_URL}/organizations/${orgId}/documents`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Upload failed: ${res.status}`));
  return res.json();
}

export interface OrgVerification {
  reviewStatus: "pending" | "approved" | "rejected";
  reviewNote: string | null;
  verificationTier: VerificationTier;
  documents: OrgDocument[];
}

// The logged-in organization's own review status and documents.
export async function fetchOrgVerification(orgId: number): Promise<OrgVerification> {
  const res = await fetch(`${API_URL}/organizations/${orgId}/verification`, { headers: authHeaders() });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Loading verification failed: ${res.status}`));
  return res.json();
}

// --- Public profiles -----------------------------------------------

export interface PublicUserProfile {
  id: number;
  displayName: string | null;
  verificationTier: VerificationTier;
  createdAt: string;
}

export async function fetchUserProfile(userId: number): Promise<PublicUserProfile> {
  const res = await fetch(`${API_URL}/users/${userId}`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /users/${userId} failed: ${res.status}`));
  return res.json();
}

export async function fetchUserPosts(userId: number): Promise<PublicPost[]> {
  const res = await fetch(`${API_URL}/users/${userId}/posts`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /users/${userId}/posts failed: ${res.status}`));
  return res.json();
}

export interface DonationMade {
  id: number;
  postId: number;
  postTitle: string;
  amount: string;
  createdAt: string;
}

export async function fetchUserDonationsMade(userId: number): Promise<DonationMade[]> {
  const res = await fetch(`${API_URL}/users/${userId}/donations-made`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET donations-made failed: ${res.status}`));
  return res.json();
}

export interface DonationReceived {
  id: number;
  postId: number;
  postTitle: string;
  donorDisplayName: string | null;
  amount: string;
  createdAt: string;
}

export async function fetchUserDonationsReceived(userId: number): Promise<DonationReceived[]> {
  const res = await fetch(`${API_URL}/users/${userId}/donations-received`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET donations-received failed: ${res.status}`));
  return res.json();
}

export async function vouchForUser(userId: number): Promise<{ id: number; verificationTier: VerificationTier }> {
  const res = await fetch(`${API_URL}/users/${userId}/vouch`, {
    method: "POST",
    headers: { ...authHeaders() },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST vouch failed: ${res.status}`));
  return res.json();
}

export interface PublicOrgProfile {
  id: number;
  name: string;
  orgType: "ngo" | "company";
  darpanId: string | null;
  reg12a80g: string | null;
  csr1Registered: boolean;
  verificationTier: VerificationTier;
  createdAt: string;
}

export async function fetchOrgProfile(orgId: number): Promise<PublicOrgProfile> {
  const res = await fetch(`${API_URL}/organizations/${orgId}`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /organizations/${orgId} failed: ${res.status}`));
  return res.json();
}

export async function fetchOrgPosts(orgId: number): Promise<PublicPost[]> {
  const res = await fetch(`${API_URL}/organizations/${orgId}/posts`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET org posts failed: ${res.status}`));
  return res.json();
}

// --- Development/Ops (manual-admin-approves workflow) -----------------
// Deliberately NOT wired into the shared session/AuthContext — kept
// local to the Admin page's own state, consistent with dev-login being
// an isolated, strippable module (see docs/ARCHITECTURE.md).

export async function devLogin(email: string, password: string): Promise<{ token: string }> {
  const res = await fetch(`${API_URL}/dev-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `POST /dev-login failed: ${res.status}`));
  return res.json();
}

export interface PendingOrganization extends PublicOrgProfile {
  documents: OrgDocument[];
}

export async function fetchPendingOrganizations(devToken: string): Promise<PendingOrganization[]> {
  const res = await fetch(`${API_URL}/organizations/pending`, {
    headers: { Authorization: `Bearer ${devToken}` },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /organizations/pending failed: ${res.status}`));
  return res.json();
}

export async function reviewOrganization(
  orgId: number,
  decision: "approve" | "reject",
  reason: string,
  devToken: string
): Promise<{ id: number; reviewStatus: string; verificationTier: VerificationTier }> {
  const res = await fetch(`${API_URL}/organizations/${orgId}/review`, {
    method: "POST",
    headers: { Authorization: `Bearer ${devToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ decision, reason }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Review failed: ${res.status}`));
  return res.json();
}

export interface PendingMilestone {
  id: number;
  postId: number;
  postTitle: string;
  authorName: string;
  seq: number;
  stepCount: number;
  title: string;
  amount: string;
  proofs: Array<{ id: number; documentUrl: string; uploadedAt: string }>;
}

export async function fetchPendingMilestones(devToken: string): Promise<PendingMilestone[]> {
  const res = await fetch(`${API_URL}/milestones/pending-review`, { headers: { Authorization: `Bearer ${devToken}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /milestones/pending-review failed: ${res.status}`));
  return res.json();
}

export async function reviewMilestone(
  milestoneId: number,
  decision: "approve" | "reject",
  reason: string,
  devToken: string
): Promise<{ id: number; status: string; nextMilestoneId: number | null; postCompleted: boolean }> {
  const res = await fetch(`${API_URL}/milestones/${milestoneId}/review`, {
    method: "POST",
    headers: { Authorization: `Bearer ${devToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ decision, reason }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Review failed: ${res.status}`));
  return res.json();
}

export interface PayoutAccount {
  id: number;
  recipientName: string;
  frozen: boolean;
  frozenReason: string | null;
  held: string;
  released: string;
}

export async function fetchPayoutAccounts(devToken: string): Promise<PayoutAccount[]> {
  const res = await fetch(`${API_URL}/payout-accounts`, { headers: { Authorization: `Bearer ${devToken}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /payout-accounts failed: ${res.status}`));
  return res.json();
}

export async function setPayoutFrozen(accountId: number, freeze: boolean, reason: string, devToken: string) {
  const res = await fetch(`${API_URL}/payout-accounts/${accountId}/${freeze ? "freeze" : "unfreeze"}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${devToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Updating payouts failed: ${res.status}`));
  return res.json();
}

export interface AdminAction {
  id: number;
  actorType: string;
  actor: string;
  action: string;
  targetType: string;
  targetId: number;
  reason: string;
  createdAt: string;
}

export async function fetchAdminActions(devToken: string): Promise<AdminAction[]> {
  const res = await fetch(`${API_URL}/admin-actions`, { headers: { Authorization: `Bearer ${devToken}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `GET /admin-actions failed: ${res.status}`));
  return res.json();
}
