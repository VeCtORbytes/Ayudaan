# Ayudaan Build Plan

A step-by-step plan from the current code to a complete V1. Follow the stages
in order: each one builds on the one before. Tick the boxes as you go.

- **Where we start:** mid Phase 0. Logins, posts, feed, simulated donations,
  ₹1 likes and comments, a hash-chained ledger, proof upload, NGO approval
  and vouching all work. Stage 1 (foundations: error handling, tests, CI)
  is done.
- **The rule for everything external:** every outside service (payments,
  escrow, ID verification, file storage, email, Polygon) is built with a
  **mock that works like the real thing**. The real version switches on
  when you put its keys in `.env`. No company registration, contract or
  account is needed to build, test or demo anything. See
  [External services](#external-services-mock-until-you-insert-keys).
- **What "complete" means here:** spec Phases 0–3 working end to end on
  mocks (Stages 2–5), real adapters written (Stage 6), deployed (Stage 7).
  **Going live** is then the Go-live checklist in Stage 8: insert keys and
  do a few one-time setup steps. Phases 4, 5 and 7 are separate products,
  listed at the end.
- **Size key:** S is about a day of focused work, M is 2–4 days, L is 1–2
  weeks. These are rough guesses for one developer.

---

## How to work through this

For every numbered step:

1. Start a branch: `git checkout -b stage2/org-signup`.
2. Build it, then run `npm run typecheck` and `npm test`.
3. Check the step's **Done when** line by hand in the running app.
4. If you changed the database schema, run `npm run db:generate`, then
   `npm run db:migrate`, and commit the new migration file.
5. If you made a real design decision, add an ADR in `docs/adr/` (next
   number: 0009). If you changed how services connect, update
   `docs/ARCHITECTURE.md`. Every new environment variable goes into
   `.env.example`.
6. Commit, push to your fork, check CI is green, merge into `main`, and
   tick the box.

Pick up your friend's later changes with
`git fetch upstream && git merge upstream/main`.

---

## External services: mock until you insert keys

Decided in ADR 0008. `apps/api/src/providers.ts` picks each service's
implementation: **all its keys set in `.env` → real adapter; otherwise →
mock.** The API prints every mock it's using when it starts. In
production (`NODE_ENV=production`) it **refuses to start** while any mock is
active, so a forgotten key can never mean fake payments on the live site.
`ALLOW_MOCKS=true` overrides that, for a public demo deployment only.

| Service | Used for | Mock (default) | Real adapter | Keys to insert | Where the keys come from | Mock built in | Real built in |
|---|---|---|---|---|---|---|---|
| Payments | Donations, ₹1 likes and comments, refunds | `MockPaymentProvider` + a simulated checkout dialog with **Pay** and **Fail** buttons | `RazorpayProvider` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay dashboard. Test keys right after sign-up; live keys after business KYC | ✅ exists; flow in 2.4 | 6.1 |
| Escrow and payouts | Holding money until a milestone is approved | `MockPayoutProvider`: records holds and releases in the database | `RazorpayRoutePayouts` | Same Razorpay keys, with Route activated | Razorpay, after Route approval | 2.5 | 6.2 |
| File storage | Proof documents, org documents | `LocalDiskStorage` (exists) | `R2Storage` | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_URL` | Cloudflare dashboard, free account | ✅ exists | 6.3 |
| Email | Verification, password reset, receipts | `ConsoleEmailSender`: prints each email, with its links, in the API log | `ResendEmailSender` | `RESEND_API_KEY`, `EMAIL_FROM` | resend.com, free tier | 3.1 | 6.4 |
| ID verification | The ID-Verified level (Aadhaar / DigiLocker) | `MockIdentityVerifier`: OTP `123456` passes, anything else fails | `KycVendorVerifier` | The vendor's keys (`AADHAAR_EKYC_API_KEY`, or `DIGILOCKER_CLIENT_ID` and `DIGILOCKER_CLIENT_SECRET`) | A licensed KYC vendor or DigiLocker partner (needs a contract) | 3.3 | 6.6 |
| Polygon anchoring | Public proof the ledger wasn't changed | `MockChainAnchor`: fake transaction hash, root kept in the database | `PolygonAnchorAdapter` (exists) | `CHAIN_ANCHOR_WALLET_PRIVATE_KEY`, `CHAIN_ANCHOR_CONTRACT_ADDRESS` (`POLYGON_RPC_URL` has a default) | A new wallet, then `npm run deploy:contract`, which prints the address | 5.2 | 5.2 (test on Amoy in 6.5) |
| Error tracking | Seeing crashes in production | Console only | Sentry | `SENTRY_DSN` | sentry.io, free tier | — | 6.5 |

**Steps for each new external service:**
1. Write or extend the interface in `apps/api/src/interfaces/`, with a short
   comment describing the contract.
2. Write the mock. It must also be able to **fail** the way the real service
   fails (declined payment, failed OTP), so the app's error handling gets
   built and tested now.
3. Register it in `providers.ts` with its key names, and add those keys
   (empty) to `.env.example`.
4. Build and test the feature against the mock.
5. Later (Stage 6), write the real adapter and pass it to `pick()` as
   `real`. Test it with free test keys wherever they exist.

Phase 0 money note: no real money moves while payments are mocked. When live
keys are inserted (which needs a registered business anyway), Razorpay Route
holds donations in escrow and releases them per milestone. A **demo
deployment** (`ALLOW_MOCKS=true`) can be shown to NGOs and your friend at any
time; the **real pilot** starts after go-live.

---

## Stage 1 — Fix the foundations (before any new features)

Fix these first. Everything later builds on them.

### 1.1 Commit the dependency fixes · S
- [x] Commit the current `package.json` and `package-lock.json` changes
  (`ws` pinned to 8.23.2).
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
  the ledger. Merged into one transaction in 2.4.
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


## Stage 2 — Phase 0: the full donation cycle, on mocks

Goal: request → donations → escrow → proof → next batch released, all
visible publicly, working end to end on mocks.

### 2.0 Mock-first services · done
- [x] `providers.ts` chooses mock or real per service from `.env` keys;
  production refuses to start on mocks (ADR 0008).

### 2.1 NGO and company sign-up · M
Right now organizations exist only in the seed data. Nobody can sign up as
one.
- [x] `POST /org-register`: creates a user, an organization and an `admin`
  membership in one transaction.
- [x] Add an `org_documents` table (org, type `darpan|12a|80g|csr1|other`,
  number, file URL, file hash, status, review note), plus
  `POST /organizations/:id/documents` for uploads. Files go through
  `documentStorage` from `providers.ts`.
- [x] Web: an org sign-up page with document upload.
- **Done when:** a new NGO can sign up, upload its documents and appear in
  the admin "pending" list.

### 2.2 Audit log of admin actions · S
The spec requires every verification change, freeze and override to be
recorded with who did it, when and why.
- [x] Add an `admin_actions` table (actor, action, target type and id,
  reason, timestamp). Rows are only ever inserted, never changed.
- [x] Route every admin action through one `logAdminAction()` helper.
- [x] Org approval gets an **approve or reject, with a reason** step.
  Rejected orgs see the reason and can upload again.
- **Done when:** every approval or rejection has a matching audit row.

### 2.3 Milestones · L (the core feature)
- [x] Add a `milestones` table: post, sequence number, title, amount,
  status (`locked`, `open`, `proof_submitted`, `approved`, `rejected`).
- [x] Creating a post requires milestones that add up to `requestedAmount`.
  Above a threshold (suggested ₹50,000) a post needs at least 2 milestones.
  Put the threshold in a single constant.
- [x] Only one milestone is `open` at a time. Donations count toward the
  open milestone.
- [x] Add `milestone_id` to `proof_of_use`. Uploading proof moves the
  milestone to `proof_submitted`.
- [x] Admin approves or rejects the proof (audit-logged). Approval opens the
  next milestone (and, from 2.5, releases its money).
- [x] Web: a milestone progress bar on each post card, proof upload per
  milestone, and a review queue on the admin page.
- **Done when:** a seeded 3-milestone post can be taken from milestone 1
  through to milestone 3 entirely through the UI.

### 2.4 Donations through a real payment flow, on the mock · L
Razorpay works in three steps: create an order, the donor pays in
Razorpay's checkout, then Razorpay calls a webhook to confirm. Build exactly
that flow now, with the mock standing in, so switching to Razorpay later is
only keys.
- [x] Change `PaymentProvider` to `createOrder()`,
  `verifyWebhookSignature()`, `parseWebhook()` and `refund()`. Update
  `MockPaymentProvider` to match: it creates fake orders and signs its own
  fake webhooks.
- [x] Add a `donations` table: post, donor (optional), purpose (donation,
  like, comment), amount, provider order ID, provider payment ID (unique),
  status (`pending`, `confirmed`, `failed`). No milestone column: which
  step a donation counts toward is worked out from the fill order (2.3).
- [x] `POST /posts/:id/donate` creates a `pending` donation and an order,
  and returns what the web app needs to open checkout.
- [x] Web: when payments are mocked, open a **simulated checkout** dialog
  with **Pay** and **Fail** buttons. The API tells the web app which
  checkout to use (`checkout.provider`). Opening Razorpay's own Checkout
  moved to 6.1, where it can be tested with Razorpay test keys.
- [x] One webhook route, `POST /webhooks/payments`: read the raw body
  (`express.raw`), verify the signature, and on success confirm the
  donation. **Confirming writes the ledger entry and updates
  `raisedAmount` in one transaction** (this finishes the leftover from
  1.4). It is keyed on the payment ID, so a repeated webhook records
  nothing new.
- [x] Likes and comments (₹1) go through the same flow. In mock mode they
  can confirm immediately without the dialog.
- **Done when:** Pay moves the progress bar and adds a ledger entry; Fail
  doesn't; sending the same webhook twice creates one ledger entry.

### 2.5 Escrow and batched payouts, on the mock · L
Each step's money is held in escrow and released to the recipient when
that step opens: step 1's straight away, later steps' once the step before
is approved.
- [x] Add a `PayoutProvider` interface: `createLinkedAccount()`,
  `holdTransfer()`, `releaseTransfer()` (modelled on Razorpay Route). Freezing
  is Ayudaan's own rule (don't release), so it isn't a provider method.
  `MockPayoutProvider` returns fake IDs; the app records everything in its
  `payouts` and `payout_accounts` tables. Registered in `providers.ts`
  (Razorpay keys, real adapter in 6.2).
- [x] An approved org gets a linked account (mock: an ID in the database).
  Individuals who post get one on their first payout.
- [x] Each confirmed donation is split across the steps it fills and held.
  Approving a step's proof opens the next step and releases the money held
  for it. Moving to the `payout` ledger entry is part of 2.6, which adds
  ledger entry kinds; without them a payout would show up in the ledger
  as a donation.
- [x] Staff can **freeze** a payout account, and unfreeze it, with a reason
  that is audit-logged. Unfreezing releases everything that came due.
- **Done when:** on the mock, money for milestone 2 shows as "held" until
  milestone 1's proof is approved, and then as "released".

### 2.6 Record decisions in the ledger too · M
The spec's ledger records *decisions and disbursements*, not just
donations.
- [x] Generalize `ledger_entries`: add a `kind` column
  (`donation`, `proof_approved`, `milestone_opened`, `payout`, and later
  `refund`, `grant_awarded`) and a `payload` jsonb column. `amount` and the
  donor become optional.
- [x] Hash over a **canonical** JSON with keys sorted recursively.
  Postgres reorders keys inside jsonb, so without sorting the hashes won't
  reproduce. Always format amounts as `"123.00"` before hashing.
- [ ] Nothing is live yet, so reset the development database instead of
  writing compatibility code for old hashes. (Run this on each developer's
  machine: drop the `public` and `drizzle` schemas, then `npm run
  db:migrate` and `npm run db:seed --workspace=apps/api`.)
- [x] A proof approval writes `proof_approved` with the document hashes in
  its payload, each step opening writes `milestone_opened` (step 1 when the
  post is created), and each escrow release (2.5) writes a `payout` entry.
- [x] Web: a "Public ledger" list on each post card, in plain words.
- **Done when:** a post's ledger shows donations, approvals, milestone
  openings and payouts in one unbroken chain, and a test recomputes every
  hash.

### 2.7 Moderation queue · M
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

### 2.8 Rate limits and safer uploads · S
- [ ] Add `express-rate-limit` on `/login`, `/register`, `/org-register`
  and the flag, comment and like routes. Also limit comments to N per user
  per post per hour, checked in the database.
- [ ] Remove EXIF and GPS data from uploaded images: re-encoding with
  `sharp` drops the metadata. Allow only images and PDFs, checked by the
  file's actual contents, not its extension.
- **Done when:** the 11th login attempt within a minute is blocked, and an
  uploaded photo has no GPS data.

### 2.9 Replace the hard-coded demo data in the web app · S
(This is placeholder UI data, not a service mock.)
- [ ] `Home.tsx` uses `MOCK_VERIFIED_ORGS`. Add a `GET /organizations?tier=`
  endpoint and use it, then delete whatever is no longer used in
  `data/mock.ts`.
- **Done when:** nothing in the web app imports `data/mock`.

### 2.10 Staff role and turning off dev login in production · M
The spec says the env-file dev login must never be the way in on
production.
- [ ] Add `is_platform_staff` to users, plus a `requireStaffAuth`
  middleware. The admin page logs in through the normal login.
- [ ] Add a `DEV_LOGIN_ENABLED` environment variable. When it isn't `true`,
  don't mount `devLoginRouter`. Set it to false in production.
- [ ] Add two-factor codes (TOTP, e.g. `otplib`) for staff accounts. This
  needs no external service or keys.
- **Done when:** with `NODE_ENV=production`, `/dev-login` returns 404, and
  admin features work for a staff account that has MFA.

**Stage 2 is complete when** an NGO can sign up, get approved, post a
3-milestone need, receive (mock) donations held in escrow, upload proof,
and have each batch released, with every step in the public ledger.

---

## Stage 3 — Phase 1 features, on mocks

### 3.1 Account basics · M
- [ ] Add an `EmailSender` interface and `ConsoleEmailSender` (prints the
  email and its links in the API log). Register it in `providers.ts` with
  `RESEND_API_KEY` and `EMAIL_FROM`.
- [ ] Email verification on sign-up, and password reset by emailed link.
- [ ] Donation receipt emails. Note: **80G tax receipts are issued by the
  NGO**, not Ayudaan. Collect the donor's PAN only if they want an 80G
  receipt.
- **Done when:** you can reset a password using the link printed in the API
  log.

### 3.2 Refunds · M
- [ ] Decide the refund policy (an open question in spec §12). Suggested:
  money on a post later proven fraudulent is refunded if it hasn't been
  released yet.
- [ ] Staff action "refund this post": calls `refund()` for each unreleased
  donation, writes `refund` ledger entries, and is audit-logged.
- **Done when:** on the mock, refunding a post returns its held donations
  and leaves released ones alone.

### 3.3 ID-Verified level and donation limits · M
- [ ] Add `MockIdentityVerifier` implementing `IdentityVerifier`: OTP
  `123456` passes, anything else fails. Register it in `providers.ts` with
  the KYC keys.
- [ ] A "Verify with Aadhaar" flow in the web app: request OTP → enter OTP
  → level becomes `id_verified`. Store only the result, the vendor's
  reference and a timestamp. **Never store Aadhaar numbers.**
- [ ] Enforce the maximum `requestedAmount` for each trust level when a
  post is created (spec §5). Put the limits in one constant.
- **Done when:** an unverified user can't post above their limit, verifies
  with `123456`, then can.

---

## Stage 4 — Phase 2: the verification and moderation pipeline

### 4.1 Make VerificationService real · M
- [ ] Wire `VerificationService` to `ManualDocumentVerifier`,
  `NGOVouchVerifier` and the identity verifier from `providers.ts`. Save
  the level, the method and the time verified.
- [ ] Re-verification: documents with an expiry date (12A or 80G validity)
  automatically lose their verified status when they lapse.

### 4.2 CSR-Eligible level · S
- [ ] Upload the CSR-1 registration and review it manually. Grant
  `csr_eligible` on top of `document_verified`.

### 4.3 Fraud signals · M
- [ ] Implement `FraudHeuristic` in `packages/fraud-heuristics`. Keep the
  real rules private (see that package's README). Starting signals: a new
  account with a large request, reused images (matching file hashes), the
  same payout account across several orgs, bursts of donations, and many
  flags.
- [ ] Posts scoring above a threshold wait in the admin queue before going
  live. Decide the review time limit (an open question in spec §12).

### 4.4 Protect sensitive documents · M
- [ ] Add a `savePrivate()` and signed-link method to `IDocumentStorage`. In
  `LocalDiskStorage`, private files are served only through a short-lived
  signed URL from the API. KYC and org documents use it; proof of use stays
  public. Log every view.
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

### 5.2 Anchoring, with a mock chain · M
- [ ] Add `MockChainAnchor` implementing `IChainAnchor`: returns a fake
  transaction hash and remembers roots so `verify()` works. Register it in
  `providers.ts`, with `PolygonAnchorAdapter` as the real adapter (keys:
  `CHAIN_ANCHOR_WALLET_PRIVATE_KEY`, `CHAIN_ANCHOR_CONTRACT_ADDRESS`).
- [ ] Add a minimal `AyudaanAnchor.sol` in
  `packages/chain-anchor/contracts`, with an `anchorRoot(bytes32)` function
  that emits a `RootAnchored(root, timestamp)` event. Use Foundry or
  Hardhat, with a test.
- [ ] Add `npm run deploy:contract`: deploys the contract with the wallet
  key and prints the address to paste into `.env`.
- [ ] Fix the TODO in `PolygonAnchorAdapter.verify`: decode the
  `RootAnchored` event and compare its root with the expected one, instead
  of only checking that the transaction succeeded.

### 5.3 Batch anchoring job · M
- [ ] `ChainAnchorService.anchorPending()` takes the ledger entries newer
  than the last anchored batch, builds a Merkle root (pairs of sha256
  hashes), anchors it and saves a `chain_anchors` row. Document the exact
  algorithm in `docs/` so outsiders can reproduce it.
- [ ] Add an `npm run anchor` script, run daily by the host's cron.
- [ ] When the real adapter is active: raise an alert (email, or a Sentry
  error) when the wallet's POL balance is low or an anchor fails.

### 5.4 "Verify on Polygon" for each entry · M
- [ ] Add a `GET /ledger/:entryId/proof` endpoint returning the entry's
  Merkle path, its batch root, the transaction hash and an explorer link
  (none while on the mock chain).
- [ ] Add a "Verify on Polygon" button to `TrustPanel`.
- **Done when:** on the mock chain, the Merkle path for any entry
  recomputes to its batch's root. On the real chain (6.5), someone outside
  the project can also check that root on PolygonScan.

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
  `grant_awarded` ledger entry. From there the milestone, escrow and proof
  steps from Stage 2 apply unchanged.
- [ ] Show "Budget to Donate" posts (a company's open grants) in the feed.
- [ ] A company CSR report: spending per NGO and per category, proof status,
  ledger links, exportable as CSV or PDF. This report is the pitch.
- **Phase 3 is complete when** a company runs one grant from creation to
  the last approved milestone, with every step in the anchored ledger.

---

## Stage 6 — Write the real adapters

Each one goes into `providers.ts` as `real`. Test each with free test keys
where they exist, then remove those keys again. Every mock keeps working,
and the existing tests keep running against the mocks.

### 6.1 Razorpay payments · M
- [ ] `RazorpayProvider`: orders, webhook signature check (needs
  `RAZORPAY_WEBHOOK_SECRET`), parsing `payment.captured` and
  `payment.failed`, refunds.
- [ ] Web: when `checkout.provider` is `"razorpay"`, load Razorpay's
  checkout script and open it with the order ID (needs
  `RAZORPAY_KEY_ID` sent to the web app). Do the same for ₹1 likes and
  comments, which today confirm instantly only in mock mode.
- **Done when:** with Razorpay **test** keys, a test card payment confirms
  through the webhook (use a tunnel such as `cloudflared` so Razorpay can
  reach your laptop).

### 6.2 Razorpay Route escrow · M
- [ ] `RazorpayRoutePayouts` implementing `PayoutProvider`: linked accounts,
  transfers on hold, releasing holds.
- [ ] Real linked accounts need the recipient's bank details and KYC:
  collect them during NGO onboarding (2.1's sign-up), since they can't be
  created on the fly like the mock does.
- **Done when:** in Razorpay test mode, a transfer stays on hold until the
  milestone is approved. (Route may need to be enabled on the account by
  Razorpay first.)

### 6.3 R2 file storage · S
- [ ] `R2Storage` implementing `IDocumentStorage`, using the S3-compatible
  API, including private files and signed links (4.4).
- **Done when:** with a free Cloudflare account's keys, uploads land in the
  bucket and open from their URLs.

### 6.4 Resend email · S
- [ ] `ResendEmailSender` implementing `EmailSender`.
- **Done when:** a password-reset email arrives in a real inbox.

### 6.5 Polygon Amoy and Sentry · S
- [ ] Create a test wallet, get free POL from the Amoy faucet, run
  `npm run deploy:contract` against Amoy, and run `npm run anchor`.
- [ ] Add Sentry to the API and web app, switched on by `SENTRY_DSN`.
- **Done when:** an anchored root shows up on Amoy PolygonScan, and a test
  error shows up in Sentry.

### 6.6 KYC vendor · M (written blind until you have a contract)
- [ ] Pick the vendor (Stage 8). Write `KycVendorVerifier` from their API
  documentation, implementing `IdentityVerifier`.
- [ ] This can't be tested without their keys. Expect a short round of
  fixes the first time real keys are inserted.

---

## Stage 7 — Deploy, and get ready to launch

### 7.1 Demo deployment · M
- [ ] Database: a hosted Postgres (Neon or Supabase), with daily backups
  turned on.
- [ ] API on Render, Railway or Fly. Web app on Vercel, Netlify or
  Cloudflare Pages. A custom domain, with HTTPS everywhere.
- [ ] Production secrets live in the host's secret settings, freshly
  generated and never copied from `.env.example`.
- [ ] Set `NODE_ENV=production` and `ALLOW_MOCKS=true`, and add a visible
  "Demo — no real money" banner whenever payments are mocked.
- **Done when:** a friend on another network can sign up, donate on the
  simulated checkout and see the ledger.

### 7.2 Launch readiness (do some of this all along)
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

## Stage 8 — Go live: insert keys

### Business steps that produce the keys (start these early, in parallel)

| Step | Gives you |
|---|---|
| Register the legal entity (Section 8 company, trust or society; get legal advice) | What Razorpay live mode and KYC vendors require |
| Razorpay account KYC, then ask Razorpay to activate Route | Live `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`, escrow |
| Contract with a KYC vendor or DigiLocker partner | Identity verification keys |
| Cloudflare, Resend and Sentry accounts (free, no business needed) | R2, email and error-tracking keys |
| A new wallet, funded with a little POL on Polygon mainnet | `CHAIN_ANCHOR_WALLET_PRIVATE_KEY` |
| Lawyer review: FCRA, 80G receipts, holding funds in escrow, terms | Permission to take real money |

### Go-live checklist
- [ ] In the host's secret settings, fill in every key from the External
  services table. Remove `ALLOW_MOCKS`.
- [ ] One-time setup steps that aren't just keys:
  - [ ] In the Razorpay dashboard, add the webhook URL
    `https://<api-domain>/webhooks/payments`, subscribe to the payment
    events, and copy its secret into `RAZORPAY_WEBHOOK_SECRET`.
  - [ ] In Resend, verify your sending domain (add the DNS records it shows
    you).
  - [ ] Run `npm run deploy:contract` against Polygon mainnet, and paste the
    printed address into `CHAIN_ANCHOR_CONTRACT_ADDRESS`.
  - [ ] Create an R2 bucket, and make only the public-files part public.
  - [ ] Set up the daily `npm run anchor` cron on the host.
- [ ] Deploy. The API refuses to start if any key is missing, and its error
  message names the missing keys.
- [ ] Do one real ₹1 donation, end to end, and refund it.
- [ ] Run the pilot: recruit 10–20 NGOs (Hyderabad first, per the spec;
  prefer ones that already hold Darpan, 12A and 80G), complete 2–3 full
  cycles, and publish each as a case study linking to its ledger.
- [ ] Pitch company CSR teams once at least one grant cycle is public.

---

## Open decisions to settle with your friend

| Decision | Needed by | Suggested default |
|---|---|---|
| Milestone threshold | 2.3 | Above ₹50,000 needs at least 2 milestones |
| Flags needed to hide a post | 2.7 | 3 |
| Refund policy | 3.2 | Refund only money not yet released |
| Donation limits per trust level | 3.3 | Set with your friend; one constant |
| Fraud review time limit | 4.3 | Within 48 hours for posts above the threshold |
| How often to anchor | 5.3 | Daily |
| KYC vendor | 6.6 | Compare a few licensed vendors on price and API |
| Document retention | 7.2 | Legal advice |

---

## Not part of "complete"

- **Phase 4: privacy and anonymity.** A Tor mirror, no IP logging and
  pseudonymous verified users. Its own project, for at-risk users.
- **Phase 5: crypto donations.** Optional, not tax-deductible in India, so
  it must carry a clear warning in the product (spec §10).
- **Phase 7: global expansion.** Compliance work per country.
