# Ayudaan Build Plan

A step-by-step plan from the current code to a complete V1. Follow the stages
in order: each one builds on the one before. Tick the boxes as you go.

- **Where we start:** mid Phase 0. Logins, posts, feed, simulated donations,
  ₹1 likes and comments, a hash-chained ledger, proof upload, NGO approval
  and vouching all work. Payments are simulated, and there is no batched
  fund release, grant flow, Polygon anchoring, tests or deployment.
- **What "complete" means here:** spec Phases 0–3 working end to end and
  deployed (Stages 1–5 below), first in test mode, then live once the
  business steps in Stage 7 are done. Phases 4, 5 and 7 are separate
  products, listed at the end.
- **Size key:** S is about a day of focused work, M is 2–4 days, L is 1–2
  weeks. These are rough guesses for one developer.

---

## How to work through this

For every numbered step:

1. Start a branch: `git checkout -b stage1/error-handling`.
2. Build it, then run `npm run typecheck` and `npm test` (from Step 1.5 on).
3. Check the step's **Done when** line by hand in the running app.
4. If you changed the database schema, run `npm run db:generate`, then
   `npm run db:migrate`, and commit the new migration file.
5. If you made a real design decision, add an ADR in `docs/adr/` (next
   number: 0008). If you changed how services connect, update
   `docs/ARCHITECTURE.md`. Every new environment variable goes into
   `.env.example`.
6. Commit, push to your fork, merge into `main`, and tick the box.

Pick up your friend's later changes with
`git fetch upstream && git merge upstream/main`.

---

## Stage 1 — Fix the foundations (before any new features)

Fix these first. Everything later builds on them.

### 1.1 Commit the dependency fixes · S
- [ ] Commit the current `package.json` and `package-lock.json` changes
  (express 4.22.3, `ws` pinned to 8.23.2).
- [x] Upgrade `drizzle-orm` to 0.45.x and `drizzle-kit` to its matching
  version. Re-run migrate and seed against a fresh database.
- [x] Upgrade vite to 6.4.6, which fixes vite's own high-severity
  advisory and the esbuild one, and move to Node 24 (`.nvmrc`). Node 20 is
  end-of-life, and the test file pattern needs Node 21 or later.
- Remaining: 4 moderate findings in drizzle-kit's bundled esbuild. That
  only affects a development command, and there's no stable fix yet
  (drizzle-kit 1.0 is still in beta).
- **Done when:** `npm audit` shows no high or critical issues, and the app
  runs.

### 1.2 Handle errors properly · S
Today an error inside a request handler (for example a donation to a post
that doesn't exist) leaves the request hanging with no response.
- [x] Upgrade Express from 4 to 5. Version 5 passes errors from async
  handlers to the error handler automatically. The routes here only use
  simple `:id` parameters, so the upgrade is small.
- [x] Add one error handler at the end of `apps/api/src/index.ts` that logs
  the error and returns `500 {message}`. Database "not found" and foreign-key
  errors should return 404 or 400 instead.
- **Done when:** `POST /posts/99999/donate` returns 404 straight away, and
  the server keeps running.

### 1.3 Fix the ledger race condition · S
In `apps/api/src/db/repositories/ledger-repository.ts`, two donations
arriving at the same moment can both read the same "last hash", which forks
the chain.
- [x] As the first statement inside the `append` transaction, run
  `SELECT pg_advisory_xact_lock(1)`. This makes ledger writes run one at a
  time.
- **Done when:** the concurrency test in 1.5 passes.

### 1.4 Check the post before accepting money · S
- [x] In `ContributionService.contribute`, load the post first. Return 404
  if it doesn't exist, and 409 if its status isn't `active` or `funded`.
- [x] Update `raisedAmount` and the `funded` status in one atomic
  statement. The ledger write is still a separate transaction: a crash
  between the two leaves `raisedAmount` short, but it can be rebuilt from
  the ledger. Merge them into one transaction in 2.4 and 2.5.
- **Done when:** donating to a flagged post returns 409.

### 1.5 Tests · M
Use Node's built-in test runner. No new framework is needed.
- [x] In `apps/api/package.json`, add `"test": "tsx --test src/**/*.test.ts"`,
  and add `"test": "npm run test --workspaces --if-present"` to the root.
- [x] Use a separate `ayudaan_test` database: run
  `CREATE DATABASE ayudaan_test` once inside the Docker Postgres, and point
  `DATABASE_URL` at it when tests run.
- [x] Write the first tests:
  - The ledger chain: each entry's `prevHash` equals the hash of the entry
    before it.
  - 20 simultaneous donations still produce one unbroken chain (proves 1.3).
  - Donating to a missing or flagged post is rejected (proves 1.4).
  - Login fails with the wrong password.
- **Done when:** `npm test` passes, and fails if you undo 1.3.

### 1.6 Continuous integration · S
- [x] Add `.github/workflows/ci.yml`: start a Postgres 16 service, then run
  `npm ci`, `npm run typecheck`, the migrations, `npm test` and
  `npm audit --audit-level=high`.
- **Done when:** every push to your fork shows a green check.

---

## Stage 2 — Finish Phase 0: the full donation cycle

Goal of the pilot: 2–3 real NGOs complete request → donations → proof →
next batch, with everything visible publicly.

### 2.0 Decide how money moves in Phase 0 · decision, write ADR 0008
Before the business is registered, the platform should **not hold donors'
money**. Recommended model:
- Donors pay the NGO (or person) **directly**, using UPI.
- Ayudaan records each payment, and the post's author confirms it arrived.
- "Released in batches" means **fundraising** happens in batches: a post is
  split into milestones, and the next milestone only opens for donations
  after proof for the previous one is approved.

Real escrow (the platform holds the money and releases it later) comes in
Stage 3 through Razorpay Route.

Also decide: likes and comments become **free but rate-limited** in
Phase 0, because a ₹1 manual UPI payment is unworkable. The ₹1 charge
returns in Stage 3. This replaces ADR 0007 for now, so record it in the
ADR as well.

### 2.1 NGO and company sign-up · M
Right now organizations exist only in the seed data. Nobody can sign up as
one.
- [ ] `POST /org-register`: creates a user, an organization and an `admin`
  membership in one transaction.
- [ ] Add an `org_documents` table (org, type `darpan|12a|80g|csr1|other`,
  number, file URL, file hash, status, review note), plus
  `POST /organizations/:id/documents` for uploads.
- [ ] Add an `upi_id` (payment address) field on organizations and on users
  who post.
- [ ] Web: an org sign-up page with document upload.
- **Done when:** a new NGO can sign up, upload its documents and appear in
  the admin "pending" list.

### 2.2 Audit log of admin actions · S
The spec requires every verification change, freeze and override to be
recorded with who did it, when and why.
- [ ] Add an `admin_actions` table (actor, action, target type and id,
  reason, timestamp). Rows are only ever inserted, never changed.
- [ ] Route every admin action through one `logAdminAction()` helper.
- [ ] Org approval gets an **approve or reject, with a reason** step.
  Rejected orgs see the reason and can upload again.
- **Done when:** every approval or rejection has a matching audit row.

### 2.3 Milestones · L (the core feature)
- [ ] Add a `milestones` table: post, sequence number, title, amount,
  status (`locked`, `open`, `proof_submitted`, `approved`, `rejected`).
- [ ] Creating a post requires milestones that add up to `requestedAmount`.
  Above a threshold (suggested ₹50,000) a post needs at least 2 milestones.
  Put the threshold in a single constant.
- [ ] Only one milestone is `open` at a time. Donations count toward the
  open milestone. When it is fully funded, it stops taking donations until
  its proof is approved.
- [ ] Add `milestone_id` to `proof_of_use`. Uploading proof moves the
  milestone to `proof_submitted`.
- [ ] Admin approves or rejects the proof (audit-logged). Approval opens the
  next milestone.
- [ ] Web: a milestone progress bar on each post card, proof upload per
  milestone, and a review queue on the admin page.
- **Done when:** a seeded 3-milestone post can be taken from milestone 1
  through to milestone 3 entirely through the UI.

### 2.4 Manual UPI donations with confirmation · M
- [ ] Add a `donations` table: post, milestone, donor (optional), amount,
  UTR (the bank's UPI reference number), status (`pending`, `confirmed`,
  `rejected`).
- [ ] Donate flow: show a UPI QR code or link for the recipient,
  `upi://pay?pa=<upi_id>&am=<amount>&tn=AYU-<donationId>`. The donor pays
  in their UPI app, then enters the UTR. The donation is saved as
  `pending`.
- [ ] The post's author, or an admin, confirms it. **Only confirmation
  writes a ledger entry and adds to `raisedAmount`.** The ledger holds
  confirmed facts only.
- [ ] Replace `MockPaymentProvider` in the donate route. Keep the mock for
  tests only.
- **Done when:** a pending donation doesn't move the progress bar; after
  confirmation it does, and it appears in the public ledger.

### 2.5 Record approvals in the ledger too · M
The spec's ledger records *decisions and disbursements*, not just
donations.
- [ ] Generalize `ledger_entries`: add a `kind` column
  (`donation`, `proof_approved`, `milestone_opened`, and later `payout`,
  `refund`, `grant_awarded`) and a `payload` jsonb column. `amount` and the
  donor become optional.
- [ ] Hash over a **canonical** JSON with keys sorted recursively.
  Postgres reorders keys inside jsonb, so without sorting the hashes won't
  reproduce. Always format amounts as `"123.00"` before hashing.
- [ ] Nothing is live yet, so reset the development database instead of
  writing compatibility code for old hashes.
- [ ] A proof approval writes `proof_approved` with the document hash in
  its payload.
- **Done when:** a post's ledger shows donations, approvals and milestone
  openings in one unbroken chain, and a test recomputes every hash.

### 2.6 Moderation queue · M
Today any logged-in user can flag a post, which hides it immediately, and
nobody can undo it.
- [ ] Add a `flags` table (post, user, reason, timestamp), one flag per
  user per post. A post is hidden automatically only after N flags (a
  constant, suggest 3), or when an admin acts.
- [ ] Admin queue of flagged posts: dismiss, hide or close, with a reason
  that is audit-logged.
- [ ] Community confirmation of proof: add a `proof_votes` table, one vote
  per verified user. Show the count as a trust signal; the admin approval
  in 2.3 stays the actual gate.
- **Done when:** one flag no longer hides a post, and an admin can restore a
  flagged post.

### 2.7 Rate limits and safer uploads · S
- [ ] Add `express-rate-limit` on `/login`, `/register`, `/org-register`
  and the flag, comment and like routes. Also limit comments to N per user
  per post per hour, checked in the database.
- [ ] Remove EXIF and GPS data from uploaded images: re-encoding with
  `sharp` drops the metadata. Allow only images and PDFs, checked by the
  file's actual contents, not its extension.
- **Done when:** the 11th login attempt within a minute is blocked, and an
  uploaded photo has no GPS data.

### 2.8 Replace the remaining mock data · S
- [ ] `Home.tsx` uses `MOCK_VERIFIED_ORGS`. Add a `GET /organizations?tier=`
  endpoint and use it, then delete whatever is no longer used in
  `data/mock.ts`.
- **Done when:** nothing in the web app imports `data/mock`.

### 2.9 Staff role and turning off dev login in production · M
The spec says the env-file dev login must never be the way in on
production.
- [ ] Add `is_platform_staff` to users, plus a `requireStaffAuth`
  middleware. The admin page logs in through the normal login.
- [ ] Add a `DEV_LOGIN_ENABLED` environment variable. When it isn't `true`,
  don't mount `devLoginRouter`. Set it to false in production.
- [ ] Add two-factor codes (TOTP, e.g. `otplib`) for staff accounts.
- **Done when:** with `NODE_ENV=production`, `/dev-login` returns 404, and
  admin features work for a staff account that has MFA.

### 2.10 Deploy · M
- [ ] Database: a hosted Postgres (Neon or Supabase), with daily backups
  turned on.
- [ ] File storage: an `R2Storage` (or S3) class implementing
  `IDocumentStorage`. Most hosts' local disk is wiped on redeploy, so files
  can't stay there.
- [ ] API on Render, Railway or Fly. Web app on Vercel, Netlify or
  Cloudflare Pages. A custom domain, with HTTPS everywhere.
- [ ] Production secrets live in the host's secret settings, freshly
  generated and never copied from `.env.example`.
- [ ] Error tracking: Sentry free tier on the API and the web app.
- **Done when:** a friend on another network can sign up, donate (manual
  UPI) and see the ledger.

### 2.11 Run the pilot · ongoing
- [ ] Recruit 10–20 NGOs (Hyderabad first, per the spec). Prefer ones that
  already hold Darpan, 12A and 80G.
- [ ] Complete 2–3 full cycles: request → donations → proof → next
  milestone.
- [ ] Publish each finished cycle as a case study page that links to its
  ledger. The CSR pitch in Stage 5 depends on these.
- **Phase 0 is complete when** at least 2 cycles are finished and published.

---

## Stage 3 — Phase 1: real payments

Test mode works right away. **Live** mode needs the business registered
(Stage 7).

### 3.1 Razorpay checkout · L
The current `PaymentProvider.charge()` returns immediately, but Razorpay
works in three steps: create an order, the donor pays in Razorpay's
checkout, then a webhook confirms the payment.
- [ ] Change the interface to `createOrder()`,
  `verifyWebhookSignature()`, `parseWebhook()` and `refund()`, and update
  the mock to match.
- [ ] Add a `RazorpayProvider` class. `POST /posts/:id/donate` now creates a
  `pending` donation plus a Razorpay order. The web app opens Razorpay
  Checkout.
- [ ] Add `POST /webhooks/razorpay`, which reads the raw request body
  (`express.raw`), verifies the signature, and on `payment.captured`
  confirms the donation. That writes the ledger entry, keyed on the payment
  ID so a repeated webhook can't record it twice.
- [ ] Keep the manual UPI path for NGOs that aren't onboarded to Razorpay.
- **Done when:** a test-mode payment confirms through the webhook, and
  sending the same webhook twice creates only one ledger entry.

### 3.2 Real escrow and batched payouts (Razorpay Route) · L
- [ ] Onboard each verified NGO as a Route **linked account**.
- [ ] Money goes to the platform's account first, then a transfer to the
  NGO is created **on hold**. Approving a milestone's proof releases the
  hold, and writes a `payout` ledger entry.
- [ ] Staff can **freeze** an NGO's payouts, with a reason that is
  audit-logged.
- **Done when:** in test mode, money only reaches the NGO's linked account
  after its milestone is approved.

### 3.3 The ₹1 likes and comments come back · S
- [ ] Re-enable ADR 0007 through Razorpay, keeping the rate limits from 2.7.

### 3.4 Refunds · M
- [ ] Decide the refund policy (an open question in spec §12). For example:
  money on a post later proven fraudulent is refunded if it hasn't been
  released yet.
- [ ] Refunds through `refund()`, recorded as `refund` ledger entries.

### 3.5 Account basics · M
- [ ] Email verification and password reset, using a transactional email
  service such as Resend or SES.
- [ ] Donation receipt emails. Note: **80G tax receipts are issued by the
  NGO**, not Ayudaan. Collect the donor's PAN only if they want an 80G
  receipt.

### 3.6 ID-Verified tier and donation limits · M (needs a KYC vendor)
- [ ] Add an `AadhaarKycVerifier` implementing `IdentityVerifier`, through a
  licensed KYC vendor or DigiLocker partner. Store only the result, the
  vendor's reference and a timestamp. **Never store Aadhaar numbers.**
- [ ] Enforce the maximum `requestedAmount` for each trust level when a
  post is created (spec §5).
- **Phase 1 is complete when** real payments, the ID-Verified tier and the
  per-level limits are all live.

---

## Stage 4 — Phase 2: the verification and moderation pipeline

### 4.1 Make VerificationService real · M
- [ ] Wire `VerificationService` to `ManualDocumentVerifier`,
  `NGOVouchVerifier` and the KYC verifier. Save the level, the method and
  the time verified.
- [ ] Re-verification: documents with an expiry date (12A or 80G validity)
  automatically lose their verified status when they lapse.

### 4.2 CSR-Eligible tier · S
- [ ] Upload the CSR-1 registration and review it manually. Grant
  `csr_eligible` on top of `document_verified`.

### 4.3 Fraud signals · M
- [ ] Implement `FraudHeuristic` in `packages/fraud-heuristics`. Keep the
  real rules private (see that package's README). Starting signals: a new
  account with a large request, reused images (matching file hashes), the
  same UPI ID across several accounts, bursts of donations, and many flags.
- [ ] Posts scoring above a threshold wait in the admin queue before going
  live. Decide the review time limit (an open question in spec §12).

### 4.4 Protect sensitive documents · M
- [ ] KYC and organization documents go to a **private** bucket and are
  served through short-lived signed links. Every view is logged. Proof of
  use stays public.
- [ ] Encrypt sensitive identifiers in the database.
- **Phase 2 is complete when** org verification, CSR-1 checks and fraud
  flagging run through the admin dashboard, with nothing done by hand in
  the database.

---

## Stage 5 — Phase 3: the public ledger on Polygon, and CSR

### 5.1 Anyone can verify the ledger · M
- [ ] Add a `GET /ledger/verify` endpoint, and a web page, that recompute
  the whole chain and report the first broken link if there is one.
- [ ] Add a `GET /ledger/export` endpoint for the full ledger as JSON, plus
  a short standalone `scripts/verify-ledger.ts` anyone can run.
- [ ] Add a database trigger that rejects `UPDATE` and `DELETE` on
  `ledger_entries`. Also give the app a database role that can only
  `INSERT` and `SELECT` on that table (spec §9).

### 5.2 Anchor contract · M
- [ ] Add a minimal `AyudaanAnchor.sol` in
  `packages/chain-anchor/contracts`, with an `anchorRoot(bytes32)` function
  that emits a `RootAnchored(root, timestamp)` event. Use Foundry or
  Hardhat, with a test.
- [ ] Deploy it to the **Polygon Amoy** testnet, using free POL from a
  faucet.
- [ ] Fix the TODO in `PolygonAnchorAdapter.verify`: decode the
  `RootAnchored` event and compare its root with the expected one, instead
  of only checking that the transaction succeeded.

### 5.3 Batch anchoring job · M
- [ ] `ChainAnchorService.anchorPending()` takes the ledger entries newer
  than the last anchored batch, builds a Merkle root (pairs of sha256
  hashes), anchors it and saves a `chain_anchors` row. Document the exact
  algorithm in `docs/` so outsiders can reproduce it.
- [ ] Add an `npm run anchor` script, run daily by the host's cron.
- [ ] Wallet operations: the private key lives in the host's secret store.
  Raise an alert (email, or a Sentry error) when the POL balance is low or
  an anchor fails.

### 5.4 "Verify on Polygon" for each entry · M
- [ ] Add a `GET /ledger/:entryId/proof` endpoint returning the entry's
  Merkle path, its batch root, the transaction hash and a PolygonScan link.
- [ ] Add a "Verify on Polygon" button to `TrustPanel`.
- **Done when:** someone outside the project can take an entry, its Merkle
  path and PolygonScan, and prove the entry hasn't changed, without trusting
  Ayudaan's servers.

### 5.5 CSR grant programme · L
The tables `grants` and `grant_applications` already exist.
- [ ] Reviewer invites: `POST /organizations/:id/members`. Only org admins
  can invite; reviewers sign in through `/org-login` with their role.
  Separate permission checks (`canApproveGrant` and so on), per spec §8.
- [ ] **Direct grant:** a company picks a CSR-eligible NGO and sets a budget.
- [ ] **Application grant:** a company publishes criteria and a deadline.
  CSR-eligible NGOs apply with a proposal, a budget and milestones.
  Reviewers approve, reject or partly fund.
- [ ] Finish `GrantService.awardGrant`: check that the NGO is
  `csr_eligible`, create a normal Post with milestones, and write a
  `grant_awarded` ledger entry. From there the milestone, proof and payout
  steps from Stages 2–3 apply unchanged.
- [ ] Show "Budget to Donate" posts (a company's open grants) in the feed.
- [ ] A company CSR report: spending per NGO and per category, proof status,
  ledger links, exportable as CSV or PDF. This report is the pitch.
- **Phase 3 is complete when** a company runs one grant from creation to
  the last approved milestone, and every step is visible on Polygon.

### 5.6 Move anchoring to Polygon mainnet · S
- [ ] Deploy the contract to Polygon mainnet, fund the wallet with a small
  amount of POL, and switch the RPC and contract address environment
  variables.

---

## Stage 6 — Ready for launch and open source (do some of this all along)

- [ ] Security pass: run `/security-review` on each big branch. Check every
  route's permission checks, the upload limits and the CORS origin.
- [ ] Restore a database backup once, to prove the backups actually work.
- [ ] Privacy policy, terms of use and a data-retention policy (an open
  question in spec §12). Have a lawyer review all three.
- [ ] Light load test of the donate and webhook paths.
- [ ] Open source (spec Phase 6): move `fraud-heuristics` into a private
  package, check that no secrets exist anywhere in the git history, and
  make the repo public. The Apache-2.0 license is already chosen.

---

## Stage 7 — Business track (in parallel, not code)

| Item | Blocks |
|---|---|
| Recruit NGOs for the pilot | 2.11 |
| Register the legal entity (Section 8 company, trust or society; get legal advice) | 3.1 and 3.2 live, 3.6 |
| Razorpay account KYC, then Route activation | 3.1 and 3.2 live |
| Contract with a KYC vendor or DigiLocker partner | 3.6 |
| Lawyer review: FCRA, 80G receipts, holding funds, terms | 3.2 live, launch |
| Fund the Polygon mainnet wallet | 5.6 |
| Pitch to company CSR teams, after at least one public grant cycle | after Phase 3 |

---

## Open decisions to settle with your friend

| Decision | Needed by | Suggested default |
|---|---|---|
| How money moves in Phase 0 | 2.0 | Direct UPI to the recipient, milestone-gated fundraising |
| Milestone threshold | 2.3 | Above ₹50,000 needs at least 2 milestones |
| Flags needed to hide a post | 2.6 | 3 |
| Refund policy | 3.4 | Refund only money not yet released |
| Fraud review time limit | 4.3 | Within 48 hours for posts above the threshold |
| Document retention | Stage 6 | Legal advice |
| How often to anchor | 5.3 | Daily |

---

## Not part of "complete"

- **Phase 4: privacy and anonymity.** A Tor mirror, no IP logging and
  pseudonymous verified users. Its own project, for at-risk users.
- **Phase 5: crypto donations.** Optional, not tax-deductible in India, so
  it must carry a clear warning in the product (spec §10).
- **Phase 7: global expansion.** Compliance work per country.
