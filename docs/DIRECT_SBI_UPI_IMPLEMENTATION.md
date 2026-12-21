# Direct SBI UPI Intent Implementation

**Date:** 2026-12-21  
**Scope:** Direct-to-SBI-account UPI Intent collection for approved Make My Home quotations, with manual bank-credit verification.  
**Status:** Implemented and locally tested against a throwaway PostgreSQL schema (migrations 001–019). **Not live-tested with a real SBI merchant VPA or real money.** SBI merchant/VPA approval is an external prerequisite.

---

## 1. Status at a glance

| Area | Status |
|---|---|
| Customer direct UPI Intent flow (Pay Now + Android generic UPI handoff + explicit iOS link + desktop QR + copy UPI ID + UTR/RRN form + pending-verification/cancel/clarification) | **Implemented and tested** (unit + DB integration + component render; no real-device/browser E2E) |
| Standard UPI Intent URI builder (`upi://pay?...&tr=...&tn=...`) with server-derived amount/reference/description and strict encoding/validation | **Implemented and tested** |
| Server-side merchant configuration validation (`NEXT_PUBLIC_UPI_VPA`, `NEXT_PUBLIC_UPI_PAYEE_NAME`) | **Implemented and tested** |
| Additive migration `019_direct_sbi_upi.sql` and `/verify` evidence table | **Implemented and tested** |
| Admin verification queue, history, verify/reject/clarification APIs and UI | **Implemented and tested** (service + API guards; UI not browser-E2E tested) |
| RBAC (`payments:read` / `payments:verify`), audit logs, idempotent concurrency | **Implemented and tested** |
| Refund tracking through existing finance workflow (`REFUND_PENDING` / `REFUNDED`) | **Implemented and tested** |
| Direct UPI end-to-end against real SBI UPI app / real merchant VPA | **Implemented, not live-tested — awaiting SBI approval/onboarding** |
| Legacy YOUPI-PG gateway checkout, webhook, provider adapter and confirmation route | **Removed** — direct SBI UPI is the only online collection path |
| Automatic SBI bank-credit API or webhook integration | **Not implemented — no such SBI API is assumed; manual verification is required** |
| Automatic refunds / contractor payouts | **Not implemented by design** |
| Production settlement activation (`YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED`) | **Remains `false`; intentionally blocked** |

> **Important:** A customer UPI app return, screenshot, SMS, UTR entry, or browser callback is **never** treated as proof of payment. A direct UPI payment is `PAID` only after an authorised finance operator records matching evidence from the receiving SBI bank account, inside one atomic transaction.

---

## 2. Architecture

### Files added/changed

| File | Purpose |
|---|---|
| `database/migrations/019_direct_sbi_upi.sql` | Additive columns on `payments` (`upi_vpa`, `upi_payee_name`, `cancelled_at`, `clarification_requested_at`, `clarification_note`, `utr_submitted_at`), direct-UPI contract check, unique reference/UTR indexes, verification queue index, append-only `direct_upi_bank_credits` table with exact-amount/INR/unique constraints and immutable trigger. |
| `src/lib/direct-upi-core.ts` | Pure helpers: config/VPA/payee validation, amount/paise formatting, attempt reference builder, standard UPI URI builder, UTR/bank reference/date/evidence validation, exact settlement-match validator, logical state mapping/view builder, IST date helper. |
| `src/lib/direct-upi-qr.ts` | Server-side QR fallback PNG data-URL generator encoding only a validated `upi://pay?...` URI. |
| `src/lib/direct-upi.ts` | Server-only service: config/availability, QR helper, start/resume/replace attempt, UTR submission/resubmission, cancel, verify (evidence + bank credit + settlement), reject, request clarification, queue and audit history. |
| `src/lib/quote-payments.ts` | Payment summary carries provider/logical state/direct-UPI attempt fields; shared settlement finalisation exported for verified direct UPI. Legacy gateway start/sync/webhook/confirmation functions were removed. |
| `src/app/api/quotes/[token]/direct-upi/route.ts` | Starts/resumes a direct UPI attempt for a selected approved milestone. |
| `src/app/api/quotes/[token]/direct-upi/[paymentId]/utr/route.ts` | Records the customer's UTR; moves payment to `review` only. |
| `src/app/api/quotes/[token]/direct-upi/[paymentId]/cancel/route.ts` | Cancels a pending attempt before a UTR is submitted. |
| `src/app/api/quotes/[token]/route.ts` | Returns direct-UPI availability, public merchant config (only VPA/payee name), and latest attempt summary. |
| `src/components/quote-payment.tsx` | Customer checkout: quotation reference, exact amount, Direct SBI UPI method, **Pay Now**, platform-aware handoff instructions, generic `upi://pay` anchor (Android may auto-open via OS/browser chooser; iOS/desktop use explicit link/QR/copy), server-generated QR, **Copy UPI ID**, UTR/RRN form, return-to-page guidance that never marks paid, clarification resubmission, cancel, pending/pending-verification/failed/cancelled/refund states. Gateway option and fake per-app buttons removed. |
| `src/app/(site)/quote/[token]/page.tsx` | Passes direct-UPI config/attempt and pre-generated QR (when a pending attempt exists) to checkout. |
| `src/app/api/admin/payments/direct-upi/route.ts` | RBAC `payments:read` queue with filters (`awaiting_verification`, `pending`, `paid`, `rejected`, `cancelled`, `refunded`, `all`). |
| `src/app/api/admin/payments/[id]/direct-upi/verify/route.ts` | RBAC `payments:verify` bank-credit verification with required evidence. |
| `src/app/api/admin/payments/[id]/direct-upi/reject/route.ts` | RBAC reject with required reason; UTR stays consumed. |
| `src/app/api/admin/payments/[id]/direct-upi/clarification/route.ts` | RBAC clarification request without changing paid state. |
| `src/app/api/admin/payments/[id]/history/route.ts` | RBAC payment/credit/audit history. |
| `src/components/admin/direct-upi-queue.tsx` | Admin verification queue UI: order/payment ID, customer, amount, UTR, timestamps, status; evidence form; reject/clarification; audit history. |
| `src/app/admin/(protected)/payments/page.tsx` | Adds direct-UPI queue above existing payments/reconciliation UI, gated by `payments:verify`. |
| `src/components/admin-payments.tsx` | Existing payment list labels direct UPI rows and routes verification through the queue; legacy confirm/reject controls removed. |
| `tests/direct-upi-core.test.ts` | Unit tests for URI/config/amount/evidence/state/QR/checkout rendering regressions. |
| `tests/support/direct-upi.test.ts` + `tests/direct-upi.test.ts` | Throwaway-schema DB integration tests covering all 17 required regression scenarios. |
| `scripts/check-env.ts`, `.env.example` | Validates direct-UPI env values and documents them. |

### Data model

Direct UPI reuses existing `orders`, `payment_schedules`, `payments`, `invoices`, `payment_refunds`, `projects` and `audit_logs`.

- `payments.provider = 'direct_upi'`
- `payments.method = 'UPI_INTENT'`
- `payments.checkout_url` stores the generated UPI Intent URI (no gateway redirect)
- `payments.provider_order_id` stores the unique attempt reference used as the standard URI `tr` field; `tn` carries a sanitized human-readable description (`Payment <quote reference>`)
- `payments.provider_payment_id` stores `dupi_<uuid>`
- `payments.upi_vpa` / `payments.upi_payee_name` snapshot the merchant config used for the attempt
- `payments.amount_paise` / `currency = 'INR'` are set from the persisted `payment_schedules` row

`payments.status` keeps the existing enum (`pending`, `review`, `paid`, `failed`, `refunded`). Logical customer/admin states map onto it:

| Logical state | `payments.status` | Meaning |
|---|---|---|
| `PENDING` | `pending` | Attempt created; await customer UPI payment |
| `PENDING_VERIFICATION` | `review` | Customer submitted a UTR; await admin bank verification |
| `PAID` | `paid` | Verified exact bank credit; receipt/invoice/project settled |
| `FAILED` | `failed` (no `cancelled_at`) | Rejected/closed attempt |
| `CANCELLED` | `failed` (`cancelled_at` set) | Customer cancelled before UTR submission |
| `REFUND_PENDING` | `paid` + open `payment_refunds` row | Refund requested, not completed |
| `REFUNDED` | `refunded` | Refund processed with bank evidence |

`direct_upi_bank_credits` is an append-only evidence ledger: one row per verified payment, exact-amount check, INR-only, unique payment/UTR/SBI bank transaction reference, and a `BEFORE UPDATE OR DELETE` trigger that rejects mutation (`mmh_block_immutable_history`). Corrections must go through an audited reversal/refund process, never by editing or deleting evidence.

---

## 3. Payment lifecycle

1. **Customer selects milestone** on `/quote/[token]` and clicks **Pay Now** (which creates or resumes the payment attempt before any UPI handoff).
2. **Server** (`startDirectUpiPayment`):
   - validates merchant config and `PAYMENTS_ENABLED`;
   - requires an approved/checkout-eligible quotation and an enabled pending/overdue milestone belonging to it;
   - reads the amount from `payment_schedules` (never from the request body);
   - serialises with an advisory lock; resumes an existing open pending attempt for the same milestone/config, or supersedes a pending attempt whose merchant snapshot changed; refuses while a `review` attempt is open;
   - inserts one `payments` row with a unique `MMH-...-<attempt suffix>` reference and URI;
   - the partial unique index allows only one open attempt per milestone.
3. **Customer pays** via the server-generated UPI Intent URI:
   `upi://pay?pa=<VPA>&pn=<PAYEE>&am=<AMOUNT>&cu=INR&tr=<UNIQUE_REFERENCE>&tn=<DESCRIPTION>`
   with values URL-encoded via `URLSearchParams` (spaces as `%20`) and all inputs validated. On Android the Pay Now flow hands the generic `upi://pay` URI to the OS/browser, which decides whether/how to show installed compatible UPI apps. iOS gets an explicit UPI link plus QR/copy fallback where browser/app support allows; desktop shows the generated QR, merchant UPI ID and copy action.
4. **Customer submits UTR/RRN** from the UPI app. Server normalises it, rejects any UTR already present on any payment row, in any `submit_direct_upi_utr` audit trail (including replaced previous UTRs), or in `direct_upi_bank_credits`, then sets status to `review` and `gateway_status = 'AWAITING_VERIFICATION'`. This never marks the payment paid.
5. **Admin verification** (`payments:verify`) checks the receiving SBI bank statement/portal and submits:
   - matched UTR (must equal customer-submitted UTR),
   - actual credited amount (must equal expected milestone amount in paise exactly; no partial payments),
   - SBI bank transaction reference,
   - transaction date (valid `YYYY-MM-DD`, not future in IST),
   - statement/bank evidence reference + evidence type (`bank_statement`, `bank_portal`, `passbook`, `other`), optional notes.
6. **Atomic verification** row-locks the payment and milestone, re-checks status/currency/amount/duplicate UTR and bank reference, inserts the immutable bank-credit row, marks payment `paid`, finalises settlement (receipt/tax invoice, project, order/enquiry state, `settle_payment` audit), and writes `verify_direct_upi_payment` audit — all in one DB transaction. Post-commit notification is sent once.
7. **Idempotency/concurrency:** repeating the exact same verification evidence returns `{ idempotent: true }` without a second credit/receipt/notification; different evidence on an already-verified payment is rejected (`ALREADY_PAID`). Concurrent verifications serialise on the payment row.

### Customer cancelled / failed handling

- **Cancel before UTR:** status becomes `failed`, `cancelled_at` set, logical `CANCELLED`; idempotent on repeat. A new attempt creates a fresh unique reference/URI.
- **Cancel after UTR:** refused (`PAYMENT_REFERENCE_SUBMITTED`); the claim must be verified/rejected by the shop so money movement is not lost.
- **Admin reject:** requires a 3–500 character reason; sets `failed`, logical `FAILED`, keeps the UTR consumed; the attempt can never be verified; a new attempt gets a new reference.
- **Clarification:** admin can request clarification on a `review` payment with a note; customer can resubmit a corrected UTR. The old UTR remains consumed and the payment stays in `review`.

---

## 4. Environment configuration

Public merchant identifiers only — **never** bank passwords, API secrets or private keys in `NEXT_PUBLIC_*`:

```env
PAYMENTS_ENABLED=true
NEXT_PUBLIC_UPI_VPA=
NEXT_PUBLIC_UPI_PAYEE_NAME=
```

- `NEXT_PUBLIC_UPI_VPA`: validated UPI VPA (`handle@psp`, strict regex) linked to the approved SBI merchant receiving account.
- `NEXT_PUBLIC_UPI_PAYEE_NAME`: controlled payee name shown in the UPI app (2–50 characters, letters/digits/spaces/basic punctuation).
- Both are validated server-side by `validateDirectUpiConfig` before any URI is generated. Missing or invalid values hide/disable direct UPI checkout; invalid values fail `npm run env:check`.
- `PAYMENTS_ENABLED=false` hides direct UPI checkout.
- Direct UPI needs only the public merchant identifiers above; no third-party gateway credentials, webhook secret or provider adapter are used.
- Do **not** put actual merchant VPA/payee values or bank details in tracked files, tests, or docs. Test fixtures use synthetic values (`merchant@okaxis`, "Make My Home").
- Keep the legacy-named `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false` gate unless a separate documented production settlement approval is complete.

---

## 5. SBI onboarding and operational requirements

The application does **not** invent or call any SBI API. Before real-money use, obtain from SBI/its merchant onboarding channel:

1. **Merchant/PSP approval** for the business entity and the receiving UPI VPA linked to the verified SBI current/savings account.
2. **Written confirmation** of the VPA and controlled payee name to configure in `NEXT_PUBLIC_UPI_VPA` / `NEXT_PUBLIC_UPI_PAYEE_NAME`.
3. **Confirmation that the VPA accepts standard UPI Intent payments** (`upi://pay?...`) from major UPI apps, and behaviour for `tn` (some PSP/bank statements may truncate or omit `tn`; the customer UTR/RRN and bank transaction reference are the primary matching evidence).
4. **Statement / bank portal access** for an authorised finance operator to verify actual credits (amount, UTR/RRN or SBI reference, transaction date, narration) in the receiving account.
5. **Settlement and dispute process** with SBI/PSP: chargebacks, failed/late credits, refunds (manual bank transfer/UPI refund procedure), and reconciliation ownership.
6. **Production checklist** signed off (below) — including that the receiving account is independently verified in MMH Bank Accounts and production secrets are configured.

Until SBI approval and real-bank verification are complete:

- Keep the direct-UPI env vars blank in production (checkout hidden).
- Do not activate production settlement (`YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false`).
- Use the service with synthetic test data only; never claim production readiness.

---

## 6. UPI Intent behaviour, handoff and QR fallback

- **Pay Now** first calls `POST /api/quotes/[token]/direct-upi` so the attempt, unique reference and URI are created/resumed server-side. No amount, VPA, payee or reference is accepted from the browser.
- **Android:** after the server response, the Pay Now click initiates a top-level handoff to the generic stored `upi://pay?...` URI (no app-specific scheme, no fake "installed app" detection). The OS/browser chooses compatible installed UPI apps; availability depends on what is installed. The page also keeps the explicit **Open UPI app & pay** anchor, QR and copy-UPI-ID fallback visible if no app opens.
- **iOS:** no universal native app chooser is promised. The explicit **Open UPI app & pay** anchor attempts the generic `upi://pay?...` link where the installed app/browser supports it; QR, merchant UPI ID and **Copy UPI ID** remain available as fallbacks.
- **Desktop:** the same server URI is rendered as a PNG QR (generated server-side with `qrcode`, returned as a data URL) alongside **Copy UPI ID** and the merchant UPI ID; customers scan with any compatible phone UPI app or pay the VPA manually for the exact amount/reference. Pay Now creates the attempt and shows this fallback.
- Both link and QR always encode the same server-stored URI for the attempt; the browser cannot modify amount, VPA, payee, description or reference.
- Instructions tell the customer to verify amount/payee in the UPI app, then submit the UTR/RRN from the app/SMS. Returning from a UPI app (visibility/focus) only refreshes status and shows "enter your UTR/RRN" guidance — no return URL query/callback marks payment paid.
- QR generation rejects anything that is not a validated `upi://pay?...` URI without whitespace/control characters.
- The UI shows quotation reference, exact amount, Direct SBI UPI method, awaiting-payment status while `PENDING`, pending bank verification after UTR submission, and never shows "Payment received" until the server reports verified `paid`.

---

## 7. Manual verification runbook (admin)

Permission model:

- `payments:read`: view queue, details and history (read-only).
- `payments:verify`: verify, reject and request clarification. Granted to `super_admin` and authorised `finance_manager` by existing finance RBAC setup.

Steps:

1. Open **Admin → Payments → Direct SBI UPI verification queue**.
2. Filter **Awaiting verification** (`review`). Each row shows payment ID, order ID, customer name/phone, milestone/reference, expected amount, submitted UTR, created/submitted timestamps and status.
3. Open the receiving SBI account statement/portal out of band and locate the credit. Confirm:
   - amount equals the expected milestone amount exactly (INR),
   - credit date and narration/Utr/SBI reference,
   - no other order has claimed the same credit/UTR.
4. In **Review & verify**, enter the matched UTR, actual credited amount, SBI bank transaction reference, transaction date, statement/bank evidence reference, evidence type and optional notes. Click **Verify & mark paid**. Any mismatch is rejected; no partial settlement is allowed.
5. Alternatively:
   - **Send clarification** with a note for the customer; they can resubmit a corrected UTR.
   - **Reject** with a reason if no matching bank credit exists or it cannot be accepted; the UTR stays consumed and the attempt closes.
6. Review **Audit history** for start, UTR submission/resubmission, clarification, reject and verification events, including actor, amount, reference, UTR, bank reference, date, statement evidence, invoice/project IDs.

Hardening enforced by service + database:

- exact amount (`direct_upi_bank_credits_exact_amount_chk`), INR-only check;
- one credit per payment (`payment_id UNIQUE`), one open attempt per milestone, one order per enquiry;
- unique UTR and SBI bank transaction reference across credits (case-insensitive trimmed indexes), plus duplicate-UTR checks across payments and audit history;
- immutable credit history trigger; all SQL parameterised; all state changes audited;
- verification idempotency and row/advisory locking for concurrent starts/verifications;
- the legacy gateway-style confirmation helper/route was removed; only the evidence-backed direct UPI verification queue can set `paid`;
- only `payments:verify` admins can call verify/reject/clarification; browser/customer routes cannot set `paid`;
- customer/admin APIs validate UUID tokens/IDs and rate-limit quote direct-UPI routes.

---

## 8. Refunds and reconciliation relationship

- Direct UPI payments use the existing `finance.requestPaymentRefund` / `processPaymentRefund` workflow.
- Requesting a refund creates an open refund row; the payment stays `paid` and the UI logical state becomes `REFUND_PENDING`. Refunds are **never** auto-completed.
- Processing a refund requires a different authorised operator and a bank/gateway refund reference; full refund sets payment `refunded` (logical `REFUNDED`), reverses the milestone for future payment, cancels/refunds project/order flows and writes audit logs. The `direct_upi_bank_credits` evidence row remains immutable for history.
- Direct UPI bank credits are recorded in `direct_upi_bank_credits`, separate from the generic settlement/bank-credit reconciliation records retained for finance reporting. If the business later wants direct-UPI credits included in the settlement reconciliation engine, map them explicitly in a future additive design; do not fabricate settlement batches.

---

## 9. Limitations and residual risks

1. **No real SBI test yet** — live UPI app/payee/VPA behavior is unverified pending SBI approval.
2. **Manual bank verification only** — no SBI bank-credit API, statement API or auto-matching; operators must check the actual SBI statement/portal and enter evidence. A mistaken operator entry is an inherent manual-process risk mitigated by RBAC, evidence fields, audit trail, immutable credits and exact-amount/duplicate checks.
3. **UPI `tn` handling differs by PSP/app** — the reference may be truncated or hidden in statements; UTR/RRN + SBI transaction reference are the matching evidence.
4. **No partial payments** — exact milestone amount is required; partial credits must be handled outside auto-settlement (refund/operational process).
5. **No automatic refunds / no contractor payouts** — refunds follow the existing evidence-backed manual workflow; payouts remain out of scope.
6. **Process-local rate limiting** (`src/lib/rate-limit.ts`) — not shared across instances; use a distributed limiter for production hardening.
7. **Admin UI/route browser E2E** — service, API guards and UI rendering are covered, but full Better Auth cookie/browser E2E should be run in staging.
8. **Production settlement activation remains blocked** — the legacy-named `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false` gate stays in place; direct UPI does not depend on a gateway, but production banking/merchant approval is still required.

---

## 10. Production checklist

- [ ] SBI merchant/VPA approved and written confirmation of exact VPA/payee name retained.
- [ ] Receiving bank account independently verified in MMH Bank Accounts (second authorised admin), with statement/cheque/pennydrop evidence out of band.
- [ ] `NEXT_PUBLIC_UPI_VPA` and `NEXT_PUBLIC_UPI_PAYEE_NAME` provisioned in production environment by authorised operator; `npm run env:check` passes.
- [ ] `PAYMENTS_ENABLED`, `NEXT_PUBLIC_UPI_VPA` and `NEXT_PUBLIC_UPI_PAYEE_NAME` intentionally set; direct UPI checkout tested in staging with a real device/UPI app using a supervised small payment after approval.
- [ ] Migration `019_direct_sbi_upi.sql` applied to staging then production; pre-check duplicate data for new unique indexes; confirm app DB role cannot update/delete `direct_upi_bank_credits` or audit logs.
- [ ] Finance operators trained on verification runbook, UTR/statement matching, rejection/clarification, refunds and evidence retention.
- [ ] Monitoring/alerting for verification queue age, failed verifications, duplicate attempts, rate limits.
- [ ] Production secrets (`DATABASE_URL`, auth secrets, `FINANCIAL_ENCRYPTION_KEY`, etc.) and backups verified.
- [ ] `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` remains `false` unless separate settlement activation approval is complete.
- [ ] Staging E2E: Android Pay Now generic UPI handoff/chooser, iOS explicit link + fallback, desktop QR, copy UPI ID, return from UPI app without auto-paid, UTR/RRN submit, duplicate UTR rejection, wrong amount rejection, admin verify exact, reject, cancel/retry, refund pending/refunded, unauthorized admin blocked, legacy gateway/confirm route absent.

---

## 11. Manual SBI test instructions (after approval)

Use a staging database and a supervised small approved amount; never use real customer credentials.

1. Set in local/staging `.env.local` (untracked) only after SBI confirms the VPA:
   `PAYMENTS_ENABLED=true`, `NEXT_PUBLIC_UPI_VPA=<approved-vpa>`, `NEXT_PUBLIC_UPI_PAYEE_NAME=<approved payee>`.
2. Run `npm run env:check`, `npm run db:migrate`, `npm run typecheck`, `npm run dev`.
3. Seed/prepare an approved quotation with an enabled pending milestone (use admin quotation/schedule flow or a staging fixture), open `/quote/<token>`.
4. Click **Pay Now**. Confirm the generated URI parameters:
   `pa=<approved-vpa>`, `pn=<approved-payee>`, `am=<exact milestone amount>`, `cu=INR`, `tr=<unique reference>`, `tn=<safe description>`.
5. Android: confirm the OS/browser chooser or compatible UPI app opens from the Pay Now tap; iOS: tap **Open UPI app & pay** where supported; confirm payee/amount/reference in the UPI app, pay a small test amount, record UTR/RRN.
6. Desktop: open the same attempt, confirm the QR image and copy UPI ID; scan with a UPI app or skip.
7. Submit the UTR/RRN; verify UI shows **Payment is awaiting bank verification**, not paid.
8. In SBI statement/bank portal, confirm the credit appears with exact amount, date, UTR/reference. In admin queue, verify with exact evidence; confirm payment becomes **Paid**, receipt/invoice/project exist, audit history populated.
9. Negative tests: verify wrong amount rejects; duplicate UTR across attempts rejects; cancel pending then retry gets new reference; reject after UTR keeps UTR consumed; read-only admin cannot verify; request refund shows `REFUND_PENDING` until processed with bank evidence.
10. Record evidence/outcome; do not flip production settlement activation or commit real bank/VPA values into git.

---

## 12. Test coverage map (17 required scenarios)

| # | Scenario | Coverage |
|---|---|---|
| 1 | Correct UPI URI generation | `tests/direct-upi-core.test.ts` URI test; DB test 1 |
| 2 | Incorrect UPI ID rejected | core config/URI test; DB test 2 |
| 3 | Incorrect amount rejected | core amount test; DB test 3 (`SCHEDULE_CHANGED`, `SCHEDULE_MISMATCH`) + exact-amount DB check |
| 4 | Missing merchant config | core config test; DB test 4; DB test 17 hidden config |
| 5 | Duplicate payment attempts | core reference test; DB test 5 (resume + concurrent + retry) |
| 6 | Duplicate UTR submission | core UTR validation; DB test 6 (same payment, cross-payment, reused after clarification, rejected UTR consumed) |
| 7 | Wrong amount verification | core exact-match test; DB test 7 |
| 8 | Unauthorized verification | DB test 8 (verify/reject read-only and empty actor) |
| 9 | Verification concurrency | DB test 9 (duplicate verify idempotency + shared bank ref across orders) |
| 10 | Browser-forged success | core logical-state test; DB test 10 (legacy helper absent; verification without bank evidence blocked; state stays review) |
| 11 | Cancelled UPI payment | DB test 11 (cancel, idempotent, no verify, retry) |
| 12 | Failed UPI payment | DB test 12 (reject, reason required, UTR consumed) |
| 13 | Refund tracking | core state test; DB test 13 (request pending, independent operator + bank evidence, refunded) |
| 14 | Ledger consistency | core state test; DB test 14 (credit/invoice/project/audit, immutable trigger, DB checks) |
| 15 | Order/payment association | DB test 15 (token isolation, schedule selection, verification scope) |
| 16 | QR fallback | core QR test; DB test 16; checkout render test |
| 17 | Desktop/mobile checkout behavior | core component render test (mobile link, desktop QR, copy UPI, pending verification, no-gateway fallback); DB test 17 status/config expose |

Also covered: migration 019 applies cleanly in a throwaway schema; legacy gateway routes/helpers absent; clarification/resubmission; immutable ledger; concurrent idempotency; refunds; RBAC; env validation.
