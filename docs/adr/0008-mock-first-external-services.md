# ADR 0008: External services run on mocks until their keys are set

**Status:** Accepted

## Context

Most real external services the spec depends on need something outside
the code before they can be used: live Razorpay payments and Route need a
registered business, Aadhaar/DigiLocker verification needs a vendor
contract, Polygon anchoring needs a funded wallet. None of that should
block building and demoing the full product.

## Decision

Every external service sits behind an interface (`PaymentProvider`,
`IDocumentStorage`, `IdentityVerifier`, `IChainAnchor`, and the ones to
come) and has a working mock. `apps/api/src/providers.ts` is the one
place that picks the implementation: if all of a service's keys are set
in `.env`, it uses the real adapter; otherwise the mock. The server logs
every mock in use at startup.

Production refuses to start while any mock is in use, so a forgotten key
can never mean fake payments on the live site. `ALLOW_MOCKS=true`
overrides this for a public demo deployment only.

Mocks must behave like the real service, including its failure paths
(a declined payment, a failed verification), so the app's handling of
those paths is built and tested before any keys exist.

## Consequences

- The whole product can be built, tested and demoed with no accounts,
  contracts or registration.
- Going live is inserting keys, plus a few one-time setup steps listed
  in the Go-live checklist in `docs/BUILD-PLAN.md`.
- A real adapter that needs a contract before keys can be had (KYC)
  can only be written against the vendor's documentation and checked
  once keys arrive; expect a short round of fixes at that point.
- This replaces the manual-UPI Phase 0 money model considered in the
  first draft of the build plan: no real money moves until live keys
  are set, and when they are, Razorpay Route holds funds in escrow.
