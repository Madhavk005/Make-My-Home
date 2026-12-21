# Financial Production Readiness Audit — YOUPI-PG Bank Accounts, Settlements & Reconciliation

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Audit date:** 2026-12-20  
**Branch:** `feature/youpi-local-payment-integration`  
**Base commit audited:** `f7af5c7` plus uncommitted migration 017/018 and finance work  
**Scope:** `database/migrations/017_bank_accounts_settlements.sql`, `database/migrations/018_financial_hardening.sql`, finance domain libraries, admin finance API routes, admin finance UI, RBAC, encryption, audit logging, environment gates, and automated tests.  
**Decision:** **NO-GO for production settlement-account activation.** Internal/staging validation may continue with activation locked (`YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false`).

> **Handling notice:** The bank account proposed by the operator is treated as **UNVERIFIED**. Its account number, account-holder name, and IFSC are deliberately excluded from this repository and from all test fixtures. They must be handled only through a secure out-of-band handover and entered through the authenticated admin UI after approval.

---

## 1. Executive Summary

The migration 017 finance implementation is structurally sound: bank-account details are encrypted at rest with AES-256-GCM, masked in every view/export, protected by independent verification and activation gates, and audited through append-only history. Settlements, line items, actual bank credits, reconciliation runs, exceptions, and exception events are separate records, and payment success is never treated as proof of bank settlement. Reconciliation detects missing settlements, duplicate references, failed/reversed settlements, amount/fee discrepancies, unmatched bank credits, and wrong-destination credits.

This audit fixed the material defects found in the implementation and added regression coverage:

- Removed real bank details from documentation and test fixtures; synthetic fixtures are now used and verified by grep.
- Blocked settlement creation against unverified or disabled destination accounts.
- Hardened settlement-to-bank-credit linking (completed settlement only, correct destination account, idempotent same-pair relink, duplicate-credit rejection).
- Made reconciliation cumulative as of the selected end date, serialised concurrent runs with a PostgreSQL advisory lock, and prevented historical runs from touching newer exceptions or exceptions under human review.
- Serialised primary-account and settlement-activation changes, mapped unique conflicts to HTTP 409, and cleared primary designation when account details change or verification is rejected.
- Added migration `018_financial_hardening.sql` with case-insensitive settlement-reference uniqueness, provider settlement-ID uniqueness, per-account bank-transaction uniqueness, and database checks that primary/active accounts must be verified and enabled.
- Added audit logging for every financial CSV export.
- Fixed date validation, bank-credit return determinism, overview activity date filtering, and related test/lint defects.

**Verification evidence (final run):**

| Check | Result |
|---|---|
| `npm run typecheck` | Exit 0 — `next typegen` succeeded; `tsc --noEmit` clean |
| `npm test` | Exit 0 — **93 tests, 93 passed, 0 failed** |
| `npm run lint` | Exit 0 — **0 errors**, 4 pre-existing warnings in `.convert-batch4.mjs`, `scripts/qa/audit.mjs`, `scripts/qa/interactions.mjs` |
| `npm run build` | Exit 0 with `NEXT_PUBLIC_SITE_URL=https://makemyhome.example.com`; without the override the local `.env.production.local` (marks `VERCEL_ENV=production`) plus local HTTP site URL triggers the intentional HTTPS guard in `src/lib/site-origin.ts`. This is a local environment-hygiene issue, not a finance code defect. |
| `npm run db:migrate` | Applied `018_financial_hardening.sql` successfully to local `mmh_local_dev`; migrations 001–017 already recorded |
| Local public schema | Finance tables empty (0 bank accounts, settlements, credits, reconciliation runs, exceptions); `audit_logs` 0; retained real customer/enquiry rows untouched (1 customer, 2 enquiries); no `Gateway Test`/`ENQ-GW-*` dummy rows remain |

Production activation remains blocked by external prerequisites: the proposed bank account is not independently verified or confirmed with YOUPI-PG, production secrets/approval are not provisioned, and reconciliation does not yet model refunds or partial/multi-settlement batches. See Sections 2, 8, and 10.

---

## 2. Security Findings by Severity

Status values: **Fixed** (remediated in this audit with regression coverage), **Open** (residual risk/recommendation), **Blocked** (external prerequisite).

### Critical

| ID | Finding | Status / required action |
|---|---|---|
| C-1 | Production settlement activation must not occur while the proposed bank account is unverified, not independently confirmed, and not confirmed as the YOUPI-PG receiving account. | **Blocked.** Keep `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false`. Complete independent verification and manual YOUPI onboarding confirmation first. |
| C-2 | Real bank-account details were present in repository documentation and test fixtures, creating a permanent secret/PII exposure in git history. | **Fixed in working tree.** Docs now explicitly omit details; tests use synthetic values; grep confirms no occurrences. **Action:** purge/squash before any public/shared push if these files were ever committed or shared. |
| C-3 | Production deployment has not been verified to possess a stable `FINANCIAL_ENCRYPTION_KEY`, secret custody/backup, or production DB migration state. | **Blocked.** Provision and verify production secrets, apply migrations 017/018, and run `scripts/check-env.ts` in the deployed environment before activation. |

### High

| ID | Finding | Remediation / status |
|---|---|---|
| H-1 | `createGatewaySettlement` accepted a destination bank account that was unverified or disabled, allowing settlement records to be attributed to an unverified destination. | **Fixed.** Requires `verification_status='verified'` and `is_enabled=TRUE`, returning 409 otherwise. Tested in `tests/support/finance-settlements.test.ts`. |
| H-2 | `linkSettlementBankCredit` could link a bank credit belonging to a different bank account than the settlement destination and did not restrict linking to completed settlements. | **Fixed.** Rejects non-completed settlements, wrong-destination credits, already-linked settlements/credits; same-pair relink is idempotent. Audit record includes both account IDs and expected/actual amounts. Tested. |
| H-3 | Reconciliation selected bank credits only inside `[from, to]` while closing all open/under-review exceptions not detected in the run. A narrow historical run could therefore auto-resolve older unrelated exceptions or interfere with manual review. | **Fixed.** Payments, settlements, line items, and bank credits are now queried cumulatively as of the end of `to`; auto-resolution applies only to `status='open'` exceptions created on/before `to`; `under_review` exceptions are left to the reviewer. Tested for future-dated scoping and event history. |
| H-4 | Concurrent reconciliation runs could race the open-exception dedupe unique index and fail/rollback. | **Fixed.** `pg_advisory_xact_lock(hashtext('mmh_reconciliation_run'))` serialises runs. Concurrent regression test passes without duplicate open exceptions. |
| H-5 | Refunds are not modelled in settlement reconciliation. A `refunded` payment is still compared as if its full amount should appear in a settlement, and settlement reversals/clawbacks after credit are only represented through settlement status, not refund-net adjustments. | **Open.** Requires a documented operating policy and a follow-up model for refund-aware settlement expectations (e.g., refunds netted in later batches, gateway reversal evidence, or explicit exclusion with evidence). Operators can resolve exceptions manually, but this is a production completeness gap and a **pre-activation blocker** for any business process that refunds before/after settlement. |

### Medium

| ID | Finding | Remediation / status |
|---|---|---|
| M-1 | Concurrent `changePrimaryBankAccount` or `activateSettlementAccount` calls could race partial unique indexes and return unhandled 500s/deadlocks. | **Fixed.** Deterministic advisory locks serialise primary changes and activation changes; `23505` is mapped to 409 `PRIMARY_CHANGE_CONFLICT` / `SETTLEMENT_ACTIVATION_CONFLICT`; row locks are ordered. Concurrent primary test passes. |
| M-2 | Duplicate settlement-reference check was application-only and case-sensitive, and duplicate bank transaction IDs lacked DB uniqueness. | **Fixed.** Migration 018 adds case-insensitive `(provider, LOWER(settlement_reference))` unique index, provider settlement-ID unique index, and `(bank_account_id, bank_transaction_id)` unique partial index. Service maps `23505` to 409 and tests duplicate transaction IDs. |
| M-3 | Database allowed `is_primary=TRUE` or `settlement_status='active'` on unverified/disabled accounts. | **Fixed.** Migration 018 adds `NOT VALID` CHECK constraints `bank_accounts_primary_verified_enabled_chk` and `bank_accounts_active_settlement_verified_chk`, enforced immediately for all new inserts/updates. Tested with direct SQL attempts. See database caveat in Section 4. |
| M-4 | Editing account number/IFSC reset verification but could leave `is_primary=TRUE`; rejecting verification did not explicitly audit deactivation/primary clearing. | **Fixed.** Updates clear `is_primary` when account details change; verification rejection clears primary and deactivates active settlement, with audit details recording both effects. Tested for account-detail change. |
| M-5 | Financial CSV exports were not recorded in the audit log. | **Fixed.** `exportFinancialCsv` writes `finance.exported` audit records with type/range/preset; route uses the helper. Tested. |
| M-6 | Production `finance:export` contains sensitive masked financial data; exports are rate-limited in-memory and logged, but there is no data-loss/tamper monitoring or retention control on exported files. | **Open.** Define retention/handling policy and alerting for export volume. |
| M-7 | Admin mutation origin check allows requests without an `Origin` header (`assertSameOrigin` returns null). This supports non-browser/server callers but weakens CSRF assurance for cookie-authenticated browser contexts if a proxy strips Origin. | **Open (hardening).** For authenticated state-changing browser requests, consider requiring `Origin` or a custom CSRF token; verify reverse-proxy behaviour. |
| M-8 | Rate limiting is process-local in-memory (`src/lib/rate-limit.ts`), so limits are not shared across server instances/restarts. | **Open.** Use Redis/upstash or equivalent distributed limiter in production, especially for admin auth and finance endpoints. |
| M-9 | Encryption format is `v1:` with a single key; no key ID/rotation or multi-key decryption path. Losing the key makes bank account numbers unrecoverable. | **Open.** Establish secret backup/rotation runbook before activation; implement key-ID/rotation if re-encryption is required. |
| M-10 | Partial settlement / one payment split across multiple settlement batches is not supported: migration 017 enforces one line per payment and per gateway payment. | **Open.** Confirm YOUPI settlement behaviour. If partial batches are possible, model line-level settled amounts or document that operator resolution is required. |

### Low

| ID | Finding | Remediation / status |
|---|---|---|
| L-1 | `recordBankCredit` returned the first row from a search query instead of the inserted record. | **Fixed.** Returns constructed view from `INSERT ... RETURNING *` and joined account fields. |
| L-2 | `expectedCreditDate`, `settledAt`, and `valueDate` were not strictly validated before PostgreSQL. | **Fixed.** Calendar-date `YYYY-MM-DD` and parseable timestamp validation added; tested. |
| L-3 | `recordBankAccountVerification` allowed duplicate `verified → verified` transitions. | **Fixed.** Returns 409 `VERIFICATION_CONFLICT` when status is unchanged. Tested. |
| L-4 | `getFinancialOverview` activity did not apply the selected date range. | **Fixed.** Activity query is bounded by `[from, to + 1 day)`. Exercised via finance DB/overview paths; add a dedicated UI assertion later. |
| L-5 | Masked exports and views rely on masked snapshots/joins; future query changes could accidentally expose raw columns. | **Open.** Keep raw encrypted column access limited to bank-account service; consider DB views/column privileges for defence in depth. |
| L-6 | Automated tests cover domain/service + database integration + pure reconciliation, but not full browser E2E or actual Next.js route handlers with real auth cookies. | **Open.** Add Playwright/Cypress API/UI tests in staging, including 401/403/CSRF/rate-limit paths. |

---

## 3. Financial Integrity Assessment

### Separated records (no conflation)

| Concept | Storage | Guarantee |
|---|---|---|
| Customer payment | `payments` | Existing YOUPI checkout/payment verification/refund flows preserved; no duplicate payment infrastructure added. |
| Gateway transaction | `payments.provider_payment_id` / gateway fields | Payment success is not treated as settlement. |
| Gateway settlement batch + line items | `gateway_settlements`, `settlement_line_items` | Unique payment mapping prevents double-counting a payment in settlements; net = gross − fee − tax validated in service and reconciliation; batch totals and line totals checked during reconciliation. |
| Actual bank credit | `bank_credits` | Independent operator-entered evidence (manual/statement import); unique credit reference and per-account bank transaction ID; no gateway API/pennydrop integration exists. |

### Reconciliation findings implemented

- Paid/refunded payment with no settlement line → `unsettled_payment` (high).
- Payment amount vs settlement line mismatch → `amount_discrepancy` (high).
- Failed or reversed settlement → `failed_settlement` (critical, title distinguishes failed/reversed).
- Settlement net ≠ gross − fee − tax → `fee_discrepancy` (high).
- Settlement gross/net ≠ sum of lines → `amount_discrepancy`/`fee_discrepancy` (high).
- Completed settlement without linked bank credit → missing/not-settled exception (high).
- Bank credit with no linked settlement or differing amount/wrong destination → unmatched/wrong-destination exceptions.
- Duplicate settlement references (case-insensitive in engine) → `duplicate_settlement_reference` (high).
- Same bank credit matched to multiple settlements is blocked at service level; reconciliation flags if present.

### Exception lifecycle and evidence

- Exceptions dedupe by key while open/under review, retain records, and record immutable events (`created`, `auto_resolved`, manual actions) in `settlement_exception_events`.
- Manual resolution requires `reconciliation:resolve`, `under_review`/open workflow, notes/evidence, and audit logging.
- Auto-resolution only occurs when a cumulative as-of-`to` reconciliation no longer detects the condition, is scoped to open exceptions created on/before `to`, never touches `under_review`, and writes both an exception event and `reconciliation.exception_auto_resolved` audit row.
- All reconciliation runs store summary counts, findings, and matched records; runs are serialised and idempotent under concurrency.

### Residual integrity gaps

1. **Refund-aware settlement modelling (H-5):** refunded payments, post-settlement refunds, and settlement reversals need an explicit operating policy/model; currently manual exception resolution is required.
2. **Partial/multiple settlements per payment (M-10):** blocked by unique line indexes; confirm gateway behaviour.
3. **Fee/tax master validation:** fee/tax values are validated arithmetically per entered record, not against a contracted YOUPI fee schedule. Discrepancies are detected for operator review; no automated fee-rate contract enforcement exists. Do not assume 0% fees without written YOUPI confirmation.

---

## 4. Database Audit

### Migration 017 objects

- `bank_accounts`: encrypted account number, last-4 check, IFSC check, verification/settlement status checks, unique fingerprint, single-primary partial unique index, single-active-settlement partial unique index.
- `bank_account_verifications`: append-only verification history (immutability trigger).
- `bank_account_audit_logs`: append-only bank-account audit history (immutability trigger); no raw account numbers.
- `bank_credits`: positive amounts, source allow-list, reference/date indexes.
- `gateway_settlements`: status enum check, amount checks, linked destination and optional `bank_credit_id`, unique `(provider, settlement_reference)` in 017; masked destination snapshot.
- `settlement_line_items`: positive amount checks; unique payment and `(settlement_id, gateway_payment_id)` to prevent double-mapping.
- `reconciliation_runs`, `reconciliation_records`: run/record history with status checks.
- `settlement_exceptions`: type/severity/status checks, dedupe partial unique index for open/under-review exceptions.
- `settlement_exception_events`: append-only event history (immutability trigger).

### Migration 018 (`018_financial_hardening.sql`)

Additive/non-destructive only; no row deletion or history rewrite:

- `idx_gateway_settlements_reference_ci` — unique `(provider, LOWER(settlement_reference))`.
- `idx_gateway_settlements_provider_settlement` — unique provider settlement ID when present.
- `idx_bank_credits_bank_transaction` — unique `(bank_account_id, bank_transaction_id)` when present.
- `bank_accounts_primary_verified_enabled_chk` — primary ⇒ verified and enabled (`NOT VALID`).
- `bank_accounts_active_settlement_verified_chk` — active settlement ⇒ verified and enabled (`NOT VALID`).

### Database caveats / actions

- `NOT VALID` constraints protect all new writes immediately but do not retroactively validate existing rows. Before production activation, confirm no violating rows exist and optionally `VALIDATE CONSTRAINT` after review. Local DB currently has zero bank accounts.
- Migration 018 unique indexes can fail on existing duplicate data; run against a production/staging clone first.
- Append-only triggers are implemented on bank audit/verification and exception-event tables; generic financial history (`audit_logs`) is append-only by application convention/migration 015 controls — verify no application role has UPDATE/DELETE grants in production.
- Local migration run: `018_financial_hardening.sql` applied; all migration tests create throwaway schemas and apply 001–018.

---

## 5. API Endpoint Audit Matrix

All routes use `adminApiGuard` (same-origin check, admin session, RBAC permission, rate limit) except read-only note where applicable; all UUID resource IDs are validated; all SQL is parameterised. Only `super_admin` and authorised `finance_manager` (permission-granted) can access these permissions.

| Endpoint (route file under `src/app/api/admin/`) | Methods | Permission(s) | Key controls verified |
|---|---|---|---|
| `bank-accounts/route.ts` | GET, POST | `bank_accounts:view`, `bank_accounts:add` | Masked list/detail; create encrypts number; duplicate fingerprint → 409; writes audit. |
| `bank-accounts/[id]/route.ts` | GET, PATCH | `bank_accounts:view`, `bank_accounts:edit` | Masked view; edit revalidates; account/IFSC change resets verification, primary, and active settlement; audit. |
| `bank-accounts/[id]/verify/route.ts` | POST | `bank_accounts:verify` | Independent verifier required (creator cannot verify); duplicate status → 409; rejection clears primary and deactivates settlement; audit. |
| `bank-accounts/[id]/activate/route.ts` | POST | `bank_accounts:activate` | Requires `confirm=true`, production activation gate, verified+enabled account, gateway receiving ref; serialises activation; only one active; audit. |
| `bank-accounts/[id]/deactivate/route.ts` | POST | `bank_accounts:activate` | Requires reason; only active account; clears activation metadata; audit. |
| `bank-accounts/[id]/primary/route.ts` | POST | `bank_accounts:change_primary` | Requires `confirm=true` + matching last 4; verified+enabled only; serialised; single primary; audit. |
| `settlements/route.ts` | GET, POST | `settlements:view`, `settlements:manage` | Input validation; destination verified+enabled; duplicate ref (case-insensitive DB) → 409; unique payment lines; audit. |
| `settlements/[id]/route.ts` | GET | `settlements:view` | Detail with masked destination; UUID check. |
| `settlements/[id]/link-credit/route.ts` | POST | `reconciliation:resolve` | Completed settlement only; destination account match; credit/settlement uniqueness; idempotent same-pair relink; audit. |
| `bank-credits/route.ts` | GET, POST | `settlements:view`, `settlements:manage` | Date validation; duplicate credit ref/transaction ID → 409; returns inserted row; audit. |
| `reconciliation/route.ts` | GET, POST | `settlements:view`, `reconciliation:resolve` | Valid range; cumulative as-of-to engine; advisory lock; scoped auto-resolution; run/records/audit. |
| `settlement-exceptions/route.ts` | GET | `settlements:view` | Filtered/paginated exception list with counts. |
| `settlement-exceptions/[id]/route.ts` | GET, PATCH | `settlements:view`, `reconciliation:resolve` | Exception detail with immutable events; resolution requires action/notes; transition validation; audit/event append. |
| `financial-overview/route.ts` | GET | `settlements:view` | Aggregate financial overview; activity bounded to selected date range; masked data only. |
| `finance/export/route.ts` | GET | `finance:export` | Type allow-list, validated period, masked CSV across all 5 export types, formula-injection escaping, `finance.exported` audit log, `no-store` download. |

### RBAC verification

- New finance permissions (`bank_accounts:view/add/edit/verify/activate/change_primary`, `settlements:view/manage`, `finance:export`, `reconciliation:resolve`) exist in DB (10 permissions) and are assigned to `finance_manager` (10/10 verified).
- Default permission resolution grants them only to `super_admin` and explicitly authorised `finance_manager`; viewer/other roles do not receive them. Covered by `tests/finance-security.test.ts` and cross-role DB service tests.
- Actual route-layer session/cookie/CSRF tests remain an E2E gap (L-6).

---

## 6. Test Coverage Matrix

Final suite: **93/93 tests passing**. Coverage relevant to this audit:

| Control / requirement | Test coverage | Location |
|---|---|---|
| Account number normalization, validation, masking, no full-number leakage | Unit | `tests/finance-security.test.ts` — mask/validation tests |
| AES-256-GCM encryption/decryption, random IV, fingerprint, wrong-key rejection | Unit | `tests/finance-security.test.ts` — encryption test |
| Production config requires ≥32-char key; activation locked unless approved | Unit | `tests/finance-security.test.ts` — config test |
| Sensitive permission isolation to Super Admin / `finance_manager` | Unit | `tests/finance-security.test.ts` — permission test |
| Settlement/bank-credit date validation | Unit | `tests/finance-security.test.ts` — date validation test |
| Strong input validation (bank, settlement arithmetic, credit) | Unit | `tests/finance-security.test.ts` |
| Encryption at rest, masked API response, no raw number in audit logs, unauthorized creation blocked | DB integration | `tests/support/finance-settlements.test.ts` test 1 |
| Independent verification, duplicate-status rejection, production activation lock, verified-only activation | DB integration | `tests/support/finance-settlements.test.ts` test 2 |
| Payment unique settlement mapping, duplicate reference rejection, payment vs bank credit separation | DB integration | `tests/support/finance-settlements.test.ts` test 3 |
| Destination must be verified and enabled; DB CHECK constraints enforce primary/active verification | DB integration + SQL | `tests/support/finance-settlements.test.ts` test 4 |
| Duplicate bank transaction ID, wrong-destination link, already-linked settlement/credit, failed-settlement link rejection, idempotent relink | DB integration | `tests/support/finance-settlements.test.ts` test 5 |
| Account edit resets verification/primary/active settlement and gateway ref; derivation rules | DB integration | `tests/support/finance-settlements.test.ts` test 6 |
| Concurrent primary changes produce exactly one primary | DB integration concurrency | `tests/support/finance-settlements.test.ts` test 7 |
| Concurrent reconciliation idempotency, cumulative history, scoped auto-resolution, immutable event history | DB integration concurrency | `tests/support/finance-settlements.test.ts` test 8 |
| All five export types redact full account numbers; CSV export writes audit log | DB integration | `tests/support/finance-settlements.test.ts` test 9 |
| Cross-role finance service authorization (read-only and settlements-only actors rejected from sensitive operations) | DB integration | `tests/support/finance-settlements.test.ts` test 10 |
| Finding engine: matched pair no findings, unsettled payment, missing bank credit, duplicate ref, amount/fee mismatch, failed/reversed settlement, unmatched credit, wrong destination | Unit | `tests/reconciliation-core.test.ts` |
| CSV escaping/formula injection, rupee formatting | Unit | `tests/reconciliation-core.test.ts` |
| Existing core financial integrity (invoice concurrency, webhook idempotency, refunds, rollback, matched-without-bank-evidence) | DB integration | `tests/support/financial-integrity.test.ts` via `tests/financial-integrity.test.ts` |
| Regression execution / schema provisioning (applies all migrations 001–018 in throwaway schema, drops test schema) | Test runners | `tests/finance-settlements.test.ts`, `tests/financial-integrity.test.ts` |

**Not covered by automated tests:** full browser/API route E2E with real Better Auth sessions, CSRF/Origin header variations, distributed rate limiting, actual production env checks, and UI rendering of every finance screen.

---

## 7. Production Configuration Checklist

| Item | Requirement | Current evidence / action |
|---|---|---|
| `FINANCIAL_ENCRYPTION_KEY` | ≥32 chars, high-entropy, server-only, never `NEXT_PUBLIC_`, stored in secret manager, backed up securely | Local env has a 44-char value and key is not tracked (`git grep` confirms). Production secret not provisioned/verified. |
| `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` | Must remain `false` until independent verification + approval; default in `.env.example` is `false` | Local is `false`. Documented approval to set `true` is a critical blocker and must be change-controlled. |
| `DATABASE_URL` | Hosted production PostgreSQL, valid URL, TLS/restricted access, migrations applied | Local dev configured; production not verified. Apply migrations 017 and 018; check duplicates before 018 indexes. |
| `NEXT_PUBLIC_SITE_URL` | HTTPS public origin in production/deployed previews | Fix local `.env.production.local`/`.env.local` interaction; build required explicit HTTPS override. Staging/production must pass `scripts/check-env.ts`. |
| `scripts/check-env.ts` | Must pass in production mode | Run in deployment pipeline before release; requires site URL, DB, encryption key ≥32 chars, payment config. |
| RBAC / admins | Only `super_admin` and explicitly authorised `finance_manager` hold finance permissions; temporary admin password rotated | Permissions verified in local DB (10/10 on finance_manager). Rotate temporary local admin credentials before sharing/deploying. |
| Bank onboarding | Independent verifier distinct from creator; manual YOUPI merchant confirmation of settlement destination; bank statement/cancelled-cheque/pennydrop evidence retained out of band | Proposed account is UNVERIFIED and not registered with YOUPI; do not seed. |
| YOUPI integration reality | Direct-UPI only; no bank settlement API/pennydrop/settlement-report integration exists | Confirm operating procedure with YOUPI support; operator statement import is the reconciliation evidence source. |
| Encryption operations | Key custody, backup, rotation plan, incident procedure if key compromised | Missing; implement before activation. |
| Audit operations | Append-only logs monitored; no UPDATE/DELETE grants on audit/finance history for app role; export retention policy | Verify DB grants in production; define policy. |
| Reconciliation operations | Daily/period reconciliation job and exception triage owner; refund/reversal procedure | Define owner/SLA; resolve H-5 refund modelling gap. |
| Monitoring/alerting | Alerts on critical/high exceptions, failed reconciliation, export spikes, repeated 403/409/429 | Not yet configured; add before activation. |
| Backups/DR | PostgreSQL PITR/backups including encrypted columns; test restore | Confirm before activation; key backup is required to decrypt restored rows. |
| Migration safety | Pre-check 018 unique index duplicates and `NOT VALID` constraints on production clone; validate after review | Pending production clone verification. |
| E2E staging | Route/auth/CSRF tests and manual checklist with activation locked | Pending. |

---

## 8. Critical Blockers (Must Clear Before Production Settlement Activation)

1. **Bank account UNVERIFIED / not onboarded with YOUPI-PG:** Proposed account details are intentionally absent from this repo. Complete independent verification (second authorised admin, not creator) and confirm the exact receiving account/VPA with YOUPI-PG via official support/merchant process. Do not assume settlement API or pennydrop availability.
2. **Production activation gate closed:** `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` is `false`. Any change to `true` requires documented approval after blockers 1, 3, 4, and 5 are complete.
3. **Production secrets and deployment verification missing:** Provision `FINANCIAL_ENCRYPTION_KEY` (and backup/rotation plan), `DATABASE_URL`, HTTPS site origin, and run `scripts/check-env.ts` in the deployed production environment.
4. **Production database migration/validation missing:** Apply 017 and 018 in staging/production; pre-check duplicate references/transactions; validate the `NOT VALID` constraints after confirming no legacy violations; verify app DB role cannot mutate append-only history.
5. **Refund-aware reconciliation gap (H-5):** Define and implement netting/expectation rules for refunded payments, post-settlement refunds, reversals, and fee/tax schedules (or explicitly document an operator-resolution SOP). Without this, real refund activity will create unresolved exceptions and obscures true settlement status.
6. **Operational controls missing:** Distributed rate limiter (M-8), Origin/CSRF hardening decision (M-7), alerting on critical/high exceptions, and staging E2E verification.

---

## 9. Remediation Delivered in This Audit

**Code changes**

- `src/lib/finance-security.ts`: strict `YYYY-MM-DD` and timestamp validation for settlement/credit dates.
- `src/lib/admin/bank-accounts.ts`: account-change clears primary; rejection clears primary/deactivates active settlement with audit details; duplicate verification status → 409; advisory-locked, deterministic serialisation for primary/activation changes; 409 mapping for unique conflicts; active-only deactivation; activation clears stale metadata.
- `src/lib/admin/settlements.ts`: verified+enabled destination requirement; strict link rules (completed, correct account, idempotent relink); duplicate bank transaction ID guard; deterministic inserted-credit return; overview activity date filtering; `exportFinancialCsv` audit helper.
- `src/app/api/admin/finance/export/route.ts`: uses audited export helper.
- `src/lib/admin/reconciliation.ts`: cumulative as-of-to bank credits; advisory lock for concurrent runs; auto-resolution limited to open exceptions created on/before `to`.
- `src/lib/reconciliation-core.ts`: detects failed and reversed settlements including empty batches; removes dead lookup.
- `database/migrations/018_financial_hardening.sql`: additive unique indexes and `NOT VALID` verification/enabled CHECK constraints.
- `src/components/admin-orders.tsx`, `admin-payments.tsx`, `admin-projects.tsx`: fix `onClick` typing for silent reload callbacks after live-refresh integration.
- `src/components/admin/live-refresh.tsx`: update ref in effect instead of during render (lint compliance; note: `services-manager.tsx` also received concurrent local state-sync adjustment in the working tree).
- `docs/BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md`: removed real/proposed bank details; runbook now references secure out-of-band handover only.

**Test/fixture changes**

- `tests/finance-security.test.ts`: synthetic account/IFSC fixtures; date validation test.
- `tests/reconciliation-core.test.ts`: reversed settlement detection and dedupe test.
- `tests/support/finance-settlements.test.ts`: synthetic fixtures; duplicate verification; destination verification; duplicate transaction/wrong-destination/failed-settlement linking; account-edit reset; concurrent primary; concurrent reconciliation + scoped auto-resolution history; export audit log; cross-role authorization.

**Deferred recommendations (owners/sequencing)**

1. Model refunds/reversals/partial batches in reconciliation or formalize an SOP before live refunds (H-5, M-10).
2. Provision production secrets/DB and run staging→production migration validation.
3. Implement distributed rate limiting and CSRF/Origin hardening decision (M-7, M-8).
4. Add key-ID/rotation support and document key custody/backup (M-9).
5. Add Playwright/API E2E tests for auth, RBAC, CSRF, export download, and UI flows.
6. Add monitoring/alerts and export handling/retention policy.
7. If real bank details were ever committed, remove them from git history before pushing/sharing broadly.

---

## 10. GO / NO-GO Decision

### Production settlement activation: **NO-GO**

Activation must remain blocked (`YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false`). The code controls, encryption, masking, RBAC, approval gate, and audit trail are improved and pass all local automated checks, but production activation is unsafe until:

- the real bank account is independently verified and confirmed as the YOUPI-PG receiving destination;
- production secrets, database migrations 017/018, and deploy-time `check-env` checks are verified;
- refund/reversal/partial-settlement handling is defined and implemented or covered by an approved SOP;
- operational security items (distributed rate limiting, CSRF/Origin hardening, monitoring, key backup/rotation, E2E staging tests) are completed and documented.

### Internal/staging testing with activation locked: **CONDITIONAL GO**

Continue staging/UAT and operator training with `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false`, masked views, synthetic fixtures, and manual YOUPI/bank evidence practice. Re-run `npm run typecheck`, `npm test`, `npm run lint`, `npm run build`, `npm run db:migrate`, and `scripts/check-env.ts` in the deployment pipeline, then submit a fresh activation review with evidence for each blocker above.

---

## 11. Addendum — Direct SBI UPI Intent implementation (2026-12-21)

A direct-to-bank UPI Intent collection path was added for quotation milestones while preserving this audit's controls and activation gate:

- **Migration `019_direct_sbi_upi.sql`** adds additive direct-UPI columns on `payments`, contract/unique indexes, and append-only `direct_upi_bank_credits` with exact-amount/INR checks, one credit per payment, globally unique UTR and SBI bank transaction reference, and an immutable-history trigger. No bank account/VPA is seeded; no production settlement activation is changed.
- **Customer flow:** standard `upi://pay?pa=...&pn=...&am=...&cu=INR&tr=...&tn=...` URI built server-side from validated `NEXT_PUBLIC_UPI_VPA` / `NEXT_PUBLIC_UPI_PAYEE_NAME` and the persisted milestone amount; Pay Now handoff, Android generic UPI chooser handoff, iOS explicit link/QR/copy fallback, desktop QR/copy fallback, UTR/RRN submission, cancellation before UTR, clarification resubmission.
- **Admin verification:** RBAC-gated (`payments:read` / `payments:verify`) queue/API/UI requires matched UTR, exact credited amount, SBI bank transaction reference, transaction date and statement/bank evidence. Verification is atomic, row-locked, idempotent on repeat, writes audit logs, reuses invoice/project/order settlement, and cannot be bypassed by the removed legacy confirm path (`/api/admin/payments/[id]/confirm` and the gateway confirmation helper were removed). One bank credit cannot settle multiple orders; UTR reuse is rejected across payment rows, audit history and credit ledger.
- **Refunds:** existing `payment_refunds` workflow; `REFUND_PENDING` until independent operator records bank evidence, `REFUNDED` after full refund; direct-UPI evidence rows remain immutable.
- **Status:** implemented and locally tested (unit + throwaway-schema DB integration + component render tests, all 17 required regression scenarios); **not live-tested with a real SBI merchant VPA/real money** and awaits SBI approval/onboarding. `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` remains `false`.
- **Residual risks:** manual bank verification relies on operator accuracy (mitigated by RBAC/evidence/audit/immutable ledger); UPI `tn` may be truncated/hidden by some PSP statements; no partial payments; no automatic bank-credit API; process-local rate limiting remains open (M-8).

Details and production/manual test checklist: `docs/DIRECT_SBI_UPI_IMPLEMENTATION.md`. Migration/test evidence should be appended to Section 1/6 after the final verification run.
