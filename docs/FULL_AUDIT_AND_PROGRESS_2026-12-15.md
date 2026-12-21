# Make My Home — Full Audit, Errors & Broken Report, and Progress Since Day 1

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Date:** 15 December 2026  
**Branch:** `feature/youpi-local-payment-integration`  
**HEAD:** `4d857dc` (`Complete roadmap admin operations, reports, and customer dashboard`)  
**Working tree:** 36 modified tracked files + 14 untracked files (uncommitted WIP)  
**Scope:** Next.js 16.5.1 storefront/admin, PostgreSQL (migrations 001–014), Better Auth, Sanity CMS, YOUPI-PG payments, enquiry attachments, docs, tests and repository hygiene.

---

## 1. Executive summary

The application is **feature-complete for its current roadmap** and passing its automated checks:

- **68/68 unit tests pass**
- **TypeScript typecheck passes**
- **ESLint passes with 0 errors and 4 warnings**
- **Production build passes**
- All **14 migrations** are present and applied on the local development database (`mmh_local_dev`)

However, it is **not yet fully production-launchable** because of a small number of financial-consistency defects, production environment/credential gaps, distributed rate-limiting limitations, and missing integration tests. None of these are build-breaking; they are mostly edge-case correctness, security hardening and operational readiness issues.

### Current verdict

| Area | Status | Notes |
| --- | --- | --- |
| Build, typecheck, lint | ✅ Pass | Lint has 4 non-blocking warnings |
| Unit tests | ✅ Pass (68/68) | All are pure unit tests; no DB/API integration tests |
| Local database migrations | ✅ Applied (001–014) | Local DB has sample/test records |
| Storefront + admin features | ✅ Built | Includes roadmap Phases 1–6 |
| Self-service customer signup | ✅ Implemented (uncommitted) | Migration `014` is also uncommitted |
| Attachment lifecycle + cleanup | ✅ Implemented (uncommitted) | Local storage empty; dry-run cleanup works |
| Production environment | ❌ Blocked | Missing production URLs, DB, Resend, upload dir, HTTPS YOUPI config |
| YOUPI live production payment | ❌ Blocked | Real merchant credentials, prod gateway URL and gateway OTP setup unavailable |
| Dependency security | ⚠️ Needs triage | `npm audit`: 1 critical / 10 high / 26 moderate overall (31 production-scope) |
| Financial correctness | ⚠️ Defects found | Refund/schedule inconsistency, invoice race, swallowed confirmation side-effects |
| Test coverage of money/API flows | ⚠️ Weak | No automated integration tests for payment, refund or DB transactions |

---

## 2. Progress since Day 1 (31 Oct → 15 Dec 2026)

**25 commits** across **46 days**, starting from `create-next-app` and ending with the payment-ledger, admin operations, reports, customer dashboard and uncommitted self-service/attachment work.

### Timeline

| Date | Commit(s) | Milestone |
| --- | --- | --- |
| **31 Oct** | `801d6a7`, `d50d2b5`, `8a47df4` | Created Next.js app; built the full Make My Home storefront redesign and documentation (110 files, ~32k lines); React bumped to 19.3.1 for Sanity compatibility |
| **1 Nov** | `920e9a5`, `698c37c`, `d09ba25` | Redesigned homepage, header, navigation and footer; added “Hire a Professional” card; reduced navigation/breadcrumb sizing |
| **3 Nov** | `1712462` | Major feature expansion: auth client/server, enquiry tracking, search, delivery checker, quantity calculator, recently viewed, rate limiter, Vercel config and admin auth |
| **5 Nov** | `0aa5d4e`, `6a92890` | Website/UX refinement; removed legacy admin product-edit code and consolidated Sanity-driven catalogue ownership; build fix for admin enquiries export |
| **11 Nov** | `b4276f4` | Category hierarchy system: migration scripts, validation, Sanity category UI, hierarchy inputs, tests; navigation/footer/search refinements |
| **12 Nov** | `ef9a325` | Allowed production build without requiring a runtime database URL at build time |
| **13 Nov** | `0100187`, `1b20f2a` | QA and design assets; database migration `007`; Better Auth + quote payment foundation; payment core, YOUPI client, webhook, confirm route, quote checkout page and admin payment list/actions; first QA audit artifacts |
| **22–24 Nov** | `f57a6f6`, `934a73d`, `5e808f6`, `266ed9c`, `8ea4f95` | Bulk product imports (batches 3–5), converter scripts, category migration/cleanup, category image assignment, Next image quality 72, YOUPI-PG checkout update |
| **13 Dec** | `6bd81d6`, `4beda92` | **YOUPI milestone payments** (migrations `008`, `009`): payment schedules, per-stage authorisation, provider abstraction (YOUPI + mock), admin schedule editor/payments UI, schedule tests. Next.js upgraded 16.4.3 → 16.5.1 for security advisory |
| **14 Dec** | `c985b29`, `3a1c6d2` | Broad roadmap implementation (RBAC, service catalogue, quotations, invoices, refunds, projects, notifications, customer linking, project enquiry form, quotation builder) and payment/refund/payment-core hardening backup commits |
| **15 Dec** | `c148f67`, `0cf6cb5`, `4d857dc` | Payment creation hardening + docs; gateway sign-in/charge integrity docs; **admin operations, orders, projects, reports, settings and customer dashboard** (35 files, ~4,600 lines) |
| **15 Dec (uncommitted)** | Working tree | Self-service customer registration (`014` + auth changes), password-reset pages, private enquiry attachment storage/access/list/delete, attachment reconciler + cleanup script, CSV/RBAC/category admin fixes, signup copy and docs updates |

### What exists now (cumulative capability)

- **Public catalogue/storefront:** CMS-driven nested categories, products, services, brands, search/filters, compare, recent views, calculator, enquiry forms (material + project/service), enquiry tracker, account dashboard.
- **Auth:** Better Auth with email/password, email verification, password reset, RBAC-backed admin console, self-service customer registration (default enabled), admin allowlist.
- **Enquiries & attachments:** PostgreSQL-backed enquiries/items, private attachment storage (outside `public`), verified owner/admin attachment access, staged delete + reconciliation cleanup.
- **Quotations:** Line-item quotation builder, versioning, customer approve/reject capability links, status history.
- **Payments:** YOUPI manual-UPI checkout on approved quotations, milestone schedules with per-stage enablement, server-side amounts, signed raw-body webhooks, delivery dedupe, payment reconciliation status, admin confirmation, refunds with two-person approval, receipts/tax invoices.
- **Operations:** Orders admin, project lifecycle/status history, notifications (in-app + optional Resend email), customer account dashboard, admin settings, business reports + CSV exports.
- **Data:** 27 tables across migrations `001`–`014`; raw SQL migration runner; Prisma schema mirrors a subset.
- **Tests:** 12 test files, 68 passing unit tests covering pure logic (payment core, schedules, finance rules, RBAC, reports, categories, enquiry rules, attachment access/storage, auth).

### Local environment snapshot

- Local DB migrations: `001` through `014` all applied.
- Local data: 5 enquiries, 5 orders, 7 payments, 2 invoices, 2 projects, 0 refunds, 0 notification rows, 0 quotation versions, 0 attachments, 0 users.
- `platform_settings.registration` = `{ "allowPublicSignUp": true }` with `updated_by = null`.

---

## 3. Current verification results

| Check | Result |
| --- | --- |
| `npm test` | **68 passed, 0 failed** (12 files) |
| `npm run typecheck` | **Passed** |
| `npm run lint` | **Passed, 0 errors, 4 warnings** — `.convert-batch4.mjs` (unused `len`), `scripts/qa/audit.mjs` (2 warnings), `scripts/qa/interactions.mjs` (1 warning) |
| `npm run build` | **Passed** |
| `npm run env:check` (development) | **Passed** |
| `npm run env:check -- --production` | **Failed as expected with local values** — see §4.1 |
| `npm run attachments:cleanup -- --dry-run` | **Passed** — 0 files scanned |
| `npm run security:check` / `npm audit` | **37 vulnerabilities** total (1 critical, 10 high, 26 moderate); `--omit=dev`: 31 (1 critical, 10 high, 20 moderate) |

---

## 4. Errors, blockers and broken items

### 4.1 Production environment check (deployment blockers)

Running `npm run env:check -- --production` against the local environment reports:

**Errors**
1. `NEXT_PUBLIC_SITE_URL` — production site origin must be a public HTTPS URL.
2. `DATABASE_URL` — must point to a hosted PostgreSQL database.
3. `RESEND_API_KEY` — required for password reset and email verification.
4. `EMAIL_FROM` — must be a verified sender address for account email.
5. `MMH_UPLOAD_DIR` — must be an absolute path on a persistent disk in production.
6. `YOUPI_API_URL` — production gateway URL must use HTTPS.

**Warning**
- `SANITY_REVALIDATE_SECRET` is empty — Sanity webhook cannot refresh content instantly.

These are expected with local values, but they confirm production configuration is still outstanding before deploy.

### 4.2 External blockers

- **YOUPI real merchant credentials**, production gateway URL, webhook registration and gateway OTP delivery are not available. A supervised first live payment has not happened yet.
- **Gateway WhatsApp/Berry OTP delivery** requires gateway-side configuration (or storefront token-handoff decision) unless `YOUPI_EXPOSE_DEV_OTP=true` locally.
- **`gh` CLI is not installed**, so automated PR creation/checks are unavailable.
- **Migration `014` and the self-service/attachment changes are uncommitted**; they need to be committed before a production deploy can apply them.

### 4.3 Dependency security findings

`npm audit` (production scope):
- **1 critical:** `cross-spawn` (Windows command/argument injection in spawn paths)
- **10 high:** `@module-federation/dts-plugin`, `@prisma/config`, `dompurify`, `effect`, `js-yaml`, `prisma`, `smol-toml`, `tar`, `undici`, `ws`
- **20 moderate**

Most are transitive through Sanity Studio/CLI, Prisma CLI and build tooling. Still needs triage and safe upgrades (`npm audit fix` where non-breaking, targeted major upgrades where needed).

### 4.4 Stale / incorrect documentation and QA artifacts

- `README.md` “Not included” section still describes `/admin` as limited to enquiry follow-up/quotation/payment confirmation; it now includes orders, projects, reports, settings and category management.
- `CLIENT_HANDOFF.md` still says the dataset has no products and `ALLOW_PUBLIC_SIGNUP` should be kept disabled — outdated after the self-registration change.
- `docs/YOUPI_LOCAL_INTEGRATION.md` states “52/52” tests; current count is 68.
- `qa/audit-report.md` and `qa/audit-results.json` are from 13 Nov 2026 and show old 500 responses / interaction failures from an earlier environment; they are not a current QA result.
- 44 QA/converter artifacts (including QA evidence screenshots, ~2.1 MB) and `.convert-batch4.mjs` / `.convert-batch5.mjs` are **tracked in Git** even though later `.gitignore` rules list them. They remain because `.gitignore` does not untrack already-committed files.

---

## 5. Code audit findings (confirmed defects and gaps)

Severity key: **P0** = fix before launch / financial-integrity or security risk; **P1** = high-priority correctness/security/operability; **P2** = medium/low hardening, performance or hygiene.

### P0 — Financial integrity and security

#### P0-1. Refund does not reverse the payment schedule (and leaves project/order data inconsistent)
**Where:** `src/lib/finance.ts` (`processPaymentRefund`), `src/lib/payment-schedules.ts`, `src/lib/account.ts`, migrations `012`/`013` (no triggers).

`processPaymentRefund` marks a fully refunded payment as `refunded` and the order as `refunded`, but never updates `payment_schedules.status`. Because:
- the customer dashboard and quote page compute paid amounts from `payment_schedules.status = 'paid'` (`loadScheduleSummary`, `loadAccountOverview`),
- `allSchedulesSettled` checks schedules,
- there is no database trigger reversing them,

a fully refunded milestone still appears **paid** to the customer, the quotation still shows zero outstanding, and the associated project stays active. This also breaks the stated invariant `sum(paid schedules) = sum(payments paid)`.

**Fix:** inside the same transaction as full/partial refund processing, update the affected schedule/project status appropriately (e.g. reverse `paid` → `pending` or add an explicit refunded/waived state, update order/payment reconciliation, audit). Add regression tests.

#### P0-2. Invoice issuance race can create duplicate invoices for one payment
**Where:** `src/lib/finance.ts` (`issueInvoiceForPayment`), `database/migrations/012_quotations_invoices_refunds.sql`.

`issueInvoiceForPayment` does a `SELECT ... WHERE payment_id = $1 LIMIT 1` followed by `INSERT`. Migration `012` creates only a non-unique index `idx_invoices_payment_id` on `invoices(payment_id)`; there is no `UNIQUE` constraint on `payment_id`. Concurrent/retried confirmation paths can therefore insert two invoices for the same payment.

**Fix:** add a partial unique index/index on `invoices(payment_id) WHERE payment_id IS NOT NULL`, use `ON CONFLICT`/`RETURNING`, and handle conflict gracefully. Add a migration (015) and test.

#### P0-3. Financial confirmation silently swallows invoice/project creation failures
**Where:** `src/lib/quote-payments.ts` (`finalizeSettlement`).

After the payment is marked settled and the transaction commits, `issueInvoiceForPayment(...).catch(() => null)` and `ensureProjectForOrder(...).catch(() => null)` suppress all errors. A customer can be marked paid with **no receipt/invoice and no project record**, with no alert or retry.

**Fix:** do not swallow errors; make the transaction fail/rollback or record an explicit pending/retry task + monitoring alert. At minimum log with payment/order IDs and surface in admin.

#### P0-4. Rate limiting is per-process only and IP detection is spoofable
**Where:** `src/lib/rate-limit.ts`.

- Limits are stored in an in-memory `Map` with no eviction and no shared store, so multi-instance/serverless deployments (Vercel) can bypass limits and each instance has its own counters.
- `getClientIp` trusts the first value in `X-Forwarded-For`; if the app is reachable without a trusted proxy that overwrites the header, an attacker can choose arbitrary IPs and bypass rate limits.
- The map grows without cleanup.

**Fix:** use a shared store (PostgreSQL/Upstash Redis/KV) for auth, quote-payment, webhook-adjacent and admin endpoints; use platform-provided client IP headers on trusted hosting; add cleanup/TTL.

### P1 — High-priority correctness, security and operability

#### P1-1. Refunds lack credit notes; invoices only support three document types
**Where:** `database/migrations/012_quotations_invoices_refunds.sql` (`doc_type CHECK`), `src/lib/finance.ts` (`processPaymentRefund`).

Refund processing updates payment/order/refund rows and audit logs but creates no credit note or reversal invoice. `invoices.doc_type` only allows `proforma | tax_invoice | receipt`. For accounting/GST completeness, refunds should issue a credit note (or documented reversal) and be linked to the original invoice/payment.

#### P1-2. Enquiry CSV export is vulnerable to spreadsheet formula injection
**Where:** `src/app/api/admin/export/enquiries/route.ts`.

The export wraps values in quotes and doubles quotes, but unlike the reports CSV helper (`toCsv` in `src/lib/reports-core.ts`, which prefixes formula-leading cells), it does **not** protect against values starting with `=`, `+`, `-`, `@`, tab or CR. Customer-controlled names/notes can therefore become spreadsheet formulas when opened in Excel/Sheets. It also lacks `Cache-Control: no-store` and `charset=utf-8` on a PII export.

**Fix:** reuse the tested `toCsv`/CSV escaping helper (and formula protections) and set `no-store`.

#### P1-3. JSON-LD is injected without escaping `<`
**Where:** `src/app/(site)/product/[slug]/page.tsx`, `src/app/(site)/category/[...slug]/page.tsx`, `src/app/(site)/categories/page.tsx`, `src/app/(site)/faq/page.tsx`, `src/app/(site)/services/[slug]/page.tsx`.

All use `dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}`. A CMS-controlled string containing `</script>` breaks out of the script element (stored XSS in the context of the site). `JSON.stringify` does not escape `<`.

**Fix:** serialize with `<` escaped (`JSON.stringify(value).replace(/</g, "\\u003c")`, also `>`/`&`/line separators) or use a shared `<JsonLd>` component.

#### P1-4. CSP still allows `'unsafe-inline'` and `'unsafe-eval'` for scripts
**Where:** `next.config.ts`.

`script-src` includes both `'unsafe-inline'` and `'unsafe-eval'` globally (the comment says this is required by Next.js and Sanity Studio). That substantially weakens XSS protection. Consider nonce-based CSP for the storefront and serve the Studio separately or restrict the loosest policy to Studio routes.

#### P1-5. Reconciliation can be marked “matched” without bank evidence
**Where:** `src/app/api/admin/payments/[id]/reconcile/route.ts`, `src/lib/finance.ts` (`reconcilePayment`), `docs/SECURITY_THREAT_MODEL.md` (requirement: evidence, not assertion).

The route accepts `reconciliationStatus` of `unreconciled | matched | discrepancy` with optional `bankReference` and `notes`. It does not require a bank reference/evidence, importer, or statement row before setting `matched`. This conflicts with the threat model’s “every RECONCILED state points to evidence” requirement.

#### P1-6. No pagination/cursors on admin and account lists
**Where:** `src/app/api/enquiries/list/route.ts` (hard `LIMIT 200`, no offset/cursor), `src/lib/orders.ts` (default 100, max 200, no offset), `src/lib/account.ts` (several `LIMIT 100` queries), `src/app/api/admin/export/enquiries/route.ts` (full-table export).

Lists silently truncate at their caps and admin screens cannot page beyond them. Add cursor/keyset pagination (created_at/id) with explicit totals and UI controls.

#### P1-7. No automated integration/DB tests for payment, refund, invoice or auth flows
**Where:** `tests/` (12 files, 68 tests).

All tests target pure helpers (payment-core, schedules math, finance-core, RBAC defaults, reports-core, category validation, enquiry/attachment cores). There are no automated tests exercising:
- `POST /api/quotes/[token]/pay` / webhook `/api/webhooks/youpi` against a real or test PostgreSQL database,
- admin confirm → schedule settlement → invoice → project creation,
- refund request/process/reject and their DB side effects,
- invoice uniqueness under concurrency,
- auth/sign-up/password-reset routes,
- attachment upload/delete/reconcile against DB.

The threat model lists duplicate checkout, duplicate webhook, wrong amount/currency/order, refund limits and append-only ledger tests; these are not present as DB/API integration tests.

#### P1-8. Production-readiness verification for YOUPI is still pending
The local flow was verified against local `youpi-pg`, but real gateway credentials, production HTTPS API URL, webhook secret registration, allowed origins and production OTP delivery still need supervised verification before real money is collected. This is primarily an external blocker rather than code, but it remains a launch gate.

### P2 — Performance, hardening and hygiene

#### P2-1. N+1 catalogue lookups during enquiry submission
**Where:** `src/app/api/enquiries/route.ts`.

`preparedItems` maps over up to 50 items and calls `getProductBySlug` per item with `Promise.all`. This is up to 50 Sanity requests per enquiry. Fetch products in one query by slugs or batch/cache lookups.

#### P2-2. Public catalogue APIs have no explicit shared caching
`/api/categories/tree`, `/children`, `/levels`, `/lookup`, `/products`, `/products/compare`, `/products/recent` route handlers do not set `Cache-Control`/`revalidate` (only search/suggest and category search do). On serverless hosting this can increase Sanity/DB load. Review caching and revalidation tags/headers.

#### P2-3. Rate limiter/API auth test coverage and IP handling
Beyond P0-4, admin routes rate-limit by IP only (`admin:${ip}`); staff behind one NAT share a bucket. Consider keying by user/session + IP for authenticated admin endpoints.

#### P2-4. `POST /api/enquiries` customer details not refreshed on repeat phone
**Where:** `src/app/api/enquiries/route.ts`.

`INSERT INTO customers ... ON CONFLICT (phone) DO UPDATE SET user_id = ..., updated_at = NOW()` updates only linkage/updated_at; changed name/email/location from a returning customer are stored on the enquiry but not the customer record. Decide whether to sync latest contact info (with privacy/case considerations).

#### P2-5. Lint warnings in ignored/legacy scripts
4 warnings remain: unused variable in `.convert-batch4.mjs`, unused expression/variable in `scripts/qa/audit.mjs`, unused expression in `scripts/qa/interactions.mjs`. These are non-blocking but should be cleaned or the files removed from lint scope.

#### P2-6. Repository hygiene
- 44 tracked files (QA evidence/screenshots + converter scripts) remain tracked despite ignore rules; consider `git rm --cached` for large QA evidence/artifacts if they are no longer needed (keep reports if they are deliverables).
- Local ignored files `.DS_Store`, empty `.env`, `.mmh-uploads/`, `tsconfig.tsbuildinfo` are present; not committed, but can be cleaned locally.
- Documentation drift listed in §4.4 should be refreshed (README, CLIENT_HANDOFF, YOUPI doc, QA report).

#### P2-7. Sanity revalidation secret handling
**Where:** `src/app/api/revalidate/route.ts`.

Secret can be provided as a query parameter (`?secret=...`), which may leak into logs/analytics, and comparison uses `!==` instead of a timing-safe compare. Prefer header-only and `crypto.timingSafeEqual`.

#### P2-8. Monitoring/alerting gaps
No alerting exists for webhook signature failures, amount mismatches, unmatched credits older than 24h, refunds above threshold, repeated admin 403s, or email delivery failures. `createNotification` swallows errors by design; that is resilient for core flows but should be observed.

---

## 6. What is working well (strengths to preserve)

- **No false settlement:** manual-UPI claims only move payment to `review`; admin bank confirmation is required, webhook and browser redirect cannot mark `paid`.
- **Server-side monetary authority:** quote/payment amounts come from DB schedules, not client bodies.
- **Webhook security:** raw-body HMAC verification, V1/V2 signature support, required delivery ID, dedupe table, payload validation, 64 KB body cap.
- **RBAC:** DB-backed roles/permissions plus env allowlist fallback; admin APIs return 401/403 JSON; reserved admin emails blocked from public signup.
- **Attachment privacy:** local storage outside `public`, verified owner/admin access, MIME byte checks, bounded size, staged delete + reconciler with dry-run; file writes moved before the DB transaction in enquiry creation.
- **Payment schedules:** per-stage enablement prevents paying future milestones early; split validation enforces exact quotation totals.
- **Refunds:** two-person rule (requester ≠ processor/rejecter), remaining-refundable balance checks, evidence reference required to process, audit trail.
- **Audit trail:** payment confirm/reject/refund/reconcile/schedule changes append to `audit_logs`.
- **Good documentation set:** README, DEPLOYMENT, SANITY_CMS, threat model, payment/data plans, YOUPI integration runbook.

---

## 7. Recommended fix order

### Before any production launch
1. Fix **P0-1 refund/schedule/project reconciliation** (migration if a new schedule status is needed + code + tests).
2. Fix **P0-2 invoice uniqueness** with a migration (`015`) and atomic upsert/conflict handling.
3. Fix **P0-3 swallowed invoice/project failures** in `finalizeSettlement`.
4. Fix **P0-4 shared rate limiting + trusted client IP** (or at minimum document/deploy behind a proxy that overwrites XFF and add a shared store before launch).
5. Fix **P1-2 CSV formula injection** in enquiries export.
6. Fix **P1-3 JSON-LD escaping**, **P1-5 reconciliation evidence requirement**.
7. Complete production env & credentials; run `env:check -- --production` to green; verify hosted DB, Resend, upload volume mount, HTTPS YOUPI gateway, webhook registration and a supervised live payment.
8. Commit the uncommitted self-service signup/attachment/cleanup work and migration `014`, then apply migrations `001`–`015` in production and verify `schema_migrations`.

### Shortly after / stabilization
9. Add DB/API integration tests for payment, webhook, confirm, invoice, refund and auth flows (P1-7).
10. Add pagination to admin/account lists (P1-6).
11. Add credit-note handling for refunds (P1-1).
12. Triage `npm audit` and upgrade/patch high/critical dependencies (P0/P1).
13. Refresh stale docs/QA report and remove or untrack obsolete QA/converter artifacts (P2-6, §4.4).
14. Address N+1 enquiry lookups, public API caching, CSP hardening, monitoring and remaining P2 items.

---

## 8. Open inputs needed from the business/operator

1. Production env values: `NEXT_PUBLIC_SITE_URL`, hosted `DATABASE_URL`/`DIRECT_URL`, `BETTER_AUTH_SECRET`, `ADMIN_EMAILS`/`MAIN_ADMIN_EMAIL`, `RESEND_API_KEY`, verified `EMAIL_FROM`, `MMH_UPLOAD_DIR` persistent volume path, HTTPS `YOUPI_API_URL`, `YOUPI_MERCHANT_ID`, `YOUPI_MERCHANT_API_KEY`, `YOUPI_WEBHOOK_SECRET`, `SANITY_REVALIDATE_SECRET`.
2. YOUPI production merchant credentials + webhook URL registration + gateway OTP delivery decision/configuration.
3. Confirmation to apply migration `014` (and future migrations) in production during deploy.
4. Approval to proceed with the P0 fixes now vs. P0+P1 scope.
5. Decision on whether to commit the existing uncommitted WIP as one or several commits and whether to keep/untrack the tracked QA evidence/artifacts.

---

*Report generated from repository state, local database, test/build/lint/security commands, and git history as of 15 December 2026.*
