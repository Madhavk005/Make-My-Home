# Make My Home — Payment Architecture Audit

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Date:** 24 November 2026  
**Scope:** Existing Make My Home repository + local `youpi-pg` checkout  
**Mode:** Read-only audit. No application code or production data was changed.

---

## 1. Executive summary

Make My Home already has a **working, end-to-end manual-UPI payment flow for approved quotations**. It is materially better than a greenfield start:

- Admin approves a quotation and issues a capability link.
- Customer opens `/quote/<token>` and starts a YOUPI `MANUAL_UPI` checkout.
- YOUPI collects the customer's UTR and sends a signed webhook.
- The webhook moves the payment to `review`; it never marks it paid.
- Only a main administrator can confirm the bank credit, which then converts the enquiry and confirms the order.
- Webhooks are HMAC-verified over the raw body, deduplicated by delivery ID, and amount-checked.
- 25 unit tests pass, including signature, tamper, replay-dedup, and "manual UPI never auto-settles" cases.

It is **not yet** the target "Payment OS". The missing pieces are structural:

1. No provider-independent interface — business logic imports YOUPI directly.
2. No milestone / payment-schedule model — one quotation equals one full payment.
3. Coarse payment states (`pending | review | paid | failed | refunded`) cannot represent observed vs reconciled.
4. No admin finance UI. `GET /api/admin/payments` exists but no page or sidebar entry consumes it.
5. No bank-statement import, reconciliation workspace, refunds, receipts, or ledger.
6. Order creation is not transactional and has no database uniqueness guarantee.
7. Authorization is binary (admin vs main admin), not finance-specific roles.

**Recommendation:** keep the existing quote checkout as the production baseline, then extend it additively. Do not merge the YOUPI repository or its database into this application.

---

## 2. Technology stack

| Layer | Technology | Evidence |
|---|---|---|
| Framework | Next.js 16.4.3, App Router, React 19.3.1 | `package.json`, `src/app` |
| Language | TypeScript 5 | `tsconfig.json` |
| Styling | Tailwind CSS 4 + Tabler CSS/React | `package.json`, `src/app/globals.css` |
| Database | PostgreSQL | `database/migrations/*.sql` |
| DB access | `pg` Pool for application SQL; Prisma 7 client generated for typed models | `src/lib/db.ts`, `src/lib/prisma.ts` |
| Schema source of truth | Raw SQL migrations + custom runner | `database/migrations/`, `scripts/migrate.ts` |
| Authentication | Better Auth 1.7 | `src/lib/auth.ts`, `src/app/api/auth/[...all]/route.ts` |
| CMS | Sanity 6 | `src/sanity/`, `sanity.config.ts` |
| Hosting | Vercel | `vercel.json`, `README.md` |
| Tests | Node `node:test` via `tsx` | `tests/`, `package.json` |

### Important schema note

Prisma is **not** the migration authority. `prisma/schema.prisma` mirrors only a subset of tables and the comment says the SQL runner remains authoritative. Any new payment tables must be added as SQL migrations and then mirrored into Prisma if typed access is needed.

---

## 3. Existing data model

### Core tables

| Table | Purpose | Migration |
|---|---|---|
| `customers` | Customer identity by phone | `001_create_enquiries.sql` |
| `enquiries` | Requirement + quotation fields (`quote_amount`, `quote_reply`, `quote_token`, `quote_approved_at`, `customer_email`) | `001`, `005`, `007` |
| `enquiry_items` | Line items | `001` |
| `audit_logs` | Admin action trail | `003` |
| `user`, `session`, `account`, `verification` | Better Auth | `002` |
| `orders` | One row per quotation payment | `006`, `007` |
| `payments` | Payment attempts | `006`, `007` |
| `crm_activity` | CRM event stream | `006` |
| `payment_webhook_events` | Webhook delivery dedupe + raw payload | `007` |

### Current constraints that matter

- `orders.amount` and `payments.amount` are `NUMERIC(12,2)`.
- `payments.status` is constrained to `pending | review | paid | failed | refunded`.
- `orders.status` is constrained to `pending | confirmed | processing | fulfilled | cancelled | refunded`.
- `idx_payments_one_open_per_order` is a partial unique index on `(order_id)` where status is `pending` or `review`.
- `payment_webhook_events.delivery_id` is the primary key.
- There is **no unique constraint on `orders.enquiry_id`**.

---

## 4. Existing payment flow (file by file)

### 4.1 Admin creates the quotation

- `src/components/admin-enquiry-detail.tsx` — admin sets status `quoted`, amount, and customer reply.
- `src/app/api/enquiries/[id]/route.ts` — PATCH validates the amount, stores it, generates `quote_token`, sets `quote_approved_at`, writes `audit_logs`.
- The quotation is effectively a financial snapshot, but **no immutable version row is stored**. Re-quoting overwrites the previous amount.

### 4.2 Customer opens the approved quote

- `src/app/(site)/quote/[token]/page.tsx` — server component; loads quote by capability token, calls `syncOpenPayment`, renders `QuotePayment`.
- `src/lib/quote-payments.ts` — `loadQuoteByToken` only returns enquiries with status `quoted` or `converted`.

### 4.3 Customer starts payment

- `src/components/quote-payment.tsx` — client component; POSTs to `/api/quotes/[token]/pay`.
- `src/app/api/quotes/[token]/pay/route.ts` — rate limits by IP, validates token, calls `startQuotePayment`.
- `src/lib/quote-payments.ts`:
  - `ensureOrder` creates/updates one `orders` row per enquiry.
  - `startQuotePayment` calls `createYoupiPayment`, supersedes older open attempts, upserts `payments`.
  - Amount always comes from the database quotation row, never the request body.

### 4.4 Gateway checkout

- `src/lib/youpi.ts` — server-only YOUPI client.
  - `POST /api/v1/payments` with `X-Merchant-Id`, `X-Merchant-Key`, `Idempotency-Key: quote:<orderId>`.
  - `GET /api/v1/payments/:id` for live status.
  - Default method `MANUAL_UPI`.
  - Credentials from `YOUPI_MERCHANT_ID`, `YOUPI_MERCHANT_API_KEY`, `YOUPI_WEBHOOK_SECRET`.
  - `PAYMENTS_ENABLED=false` disables checkout.

### 4.5 Webhook

- `src/app/api/webhooks/youpi/route.ts` — reads raw body, verifies `X-Gateway-Signature` / `X-Gateway-Signature-V2`, parses JSON, dedupes on `X-Gateway-Delivery-Id`.
- `src/lib/quote-payments.ts` — `applyYoupiWebhook`:
  - Inserts `payment_webhook_events` inside a transaction; duplicate delivery returns early.
  - Locks the payment row `FOR UPDATE`.
  - Rejects the state change if `amountPaise` does not match the stored amount.
  - Maps the event to a local status; only `RECONCILED` (or COD/counter `SUCCESS`) becomes `paid`.
  - On `paid`, confirms the order and converts the enquiry.
- `src/lib/payment-core.ts` — pure HMAC/amount/status helpers with no environment access; unit tested.

### 4.6 Polling / missed webhook recovery

- `src/app/api/quotes/[token]/route.ts` — public status endpoint; calls `syncOpenPayment`.
- `syncOpenPayment` reads gateway status and updates local state, but never downgrades `review`.

### 4.7 Admin confirmation

- `src/app/api/admin/payments/[id]/confirm/route.ts` — requires an admin session; when `MAIN_ADMIN_EMAIL` is set, only that identity may confirm.
- `confirmPayment` in `src/lib/quote-payments.ts`:
  - Locks the payment row.
  - `verified` → `paid`, confirms order, converts enquiry.
  - `rejected` → `failed`, requires a reason.
  - Writes `audit_logs` in the same transaction.
- **No admin page currently calls this endpoint.** There is no payments list screen, no confirm/reject UI, and no sidebar entry.

### 4.8 Current local state machine

```
pending ──webhook MANUAL_REVIEW/OBSERVED_SUCCESS──▶ review
pending ──webhook FAILED/EXPIRED/CANCELLED────────▶ failed
review  ──admin verified──────────────────────────▶ paid
review  ──admin rejected──────────────────────────▶ failed
pending/review ──gateway RECONCILED───────────────▶ paid
paid ──(no refund flow yet)───────────────────────▶ refunded (unused)
```

---

## 5. Authentication and authorization

- `src/lib/auth.ts` configures Better Auth.
- `src/lib/admin-auth.ts`:
  - `ADMIN_EMAILS` comma-separated allowlist; empty allowlist denies everyone (good).
  - `MAIN_ADMIN_EMAIL` gates money-moving operations.
  - `getAdminSession`, `requireAdmin`, `getAdminApiSession`.
- Admin UI lives under `src/app/admin/(protected)` and is guarded by `requireAdmin`.
- `src/lib/rate-limit.ts` is an in-memory fixed-window limiter (per process).
- No finance-specific role exists. Any allowlisted admin can read payment data; only the main admin can confirm/reject.

---

## 6. What is already strong

1. **No false settlement.** A manual-UPI claim is never marked paid by webhook or browser redirect.
2. **Raw-body HMAC** with timing-safe comparison and optional timestamp-bound V2 signature.
3. **Delivery-ID deduplication** at the database level.
4. **Server-side amounts.** The client cannot choose the amount.
5. **Capability-token access.** Quote links are unguessable UUIDs; the public status response omits phone/email.
6. **Audit trail** for confirmations and rejections.
7. **Secrets server-side**; no gateway credentials in the browser bundle.
8. **Graceful degradation** when credentials are absent.
9. **Unit tests** for the security-critical pure functions.

---

## 7. Gap analysis against the target Payment OS

| Target capability | Status | Evidence / gap |
|---|---|---|
| Quotation engine with immutable versions | Partial | `enquiries.quote_amount` is overwritten on re-quote; no version table |
| Quotation approval snapshot | Partial | `quote_approved_at` exists; no snapshot of line items/tax |
| Payment schedules / milestones | **Missing** | One order = full quotation amount |
| Provider-independent interface | **Missing** | `quote-payments.ts` imports `youpi.ts` directly |
| Mock provider | **Missing** | No test provider |
| Rich lifecycle states | **Missing** | DB check constraint allows only 5 states |
| Observed vs reconciled separation | Partial | `review` conflates them; no `settlement_state` enum |
| Bank statement import | **Missing** | No tables, no UI |
| Reconciliation workspace | **Missing** | No tables, no UI |
| Refunds | **Missing** | `refunded` status exists but no flow/table |
| Receipts | **Missing** | No receipt model or PDF/print view |
| Financial ledger | **Missing** | No immutable double-entry or running-balance table |
| Admin finance dashboard | **Missing UI** | `GET /api/admin/payments` exists; no page/sidebar |
| Payment observations (SMS/Gmail) | Partial | Only webhook payloads are stored |
| Project milestone automation | **Missing** | No project/milestone model |
| Finance roles / RBAC | Partial | Binary admin vs main admin |
| Distributed rate limiting | **Missing** | In-memory map |
| Order uniqueness under concurrency | **Missing** | No unique index on `orders.enquiry_id`; multi-statement create |
| Webhook currency validation | **Missing** | Only amount is checked |
| Webhook order/reference match | **Missing** | Payment ID is matched, but `orderId` is not compared to `orders.gateway_order_id` |
| Confirmation state machine | Partial | A `failed` payment can be marked `verified`; only `paid` is blocked |
| Receipt download | **Missing** | No endpoint |
| Admin dashboard health | Bug | `src/app/admin/(protected)/page.tsx` queries `session.expires_at`, but Better Auth stores `"expiresAt"`; the query fails and metrics silently fall back to `{}` |

---

## 8. Environment and deployment inventory

Relevant variables from `.env.example`:

```
PAYMENTS_ENABLED=true
YOUPI_API_URL=http://localhost:7000
YOUPI_MERCHANT_ID=
YOUPI_MERCHANT_API_KEY=
YOUPI_WEBHOOK_SECRET=
YOUPI_METHOD=MANUAL_UPI
YOUPI_REQUEST_TIMEOUT_MS=15000
```

Plus `DATABASE_URL`, `DATABASE_MIGRATION_URL` / `DIRECT_URL`, `ADMIN_EMAILS`, `MAIN_ADMIN_EMAIL`, Better Auth secrets, Sanity keys.

- `.env` is empty; `.env.local` only contains Sanity public keys. No local database URL is configured, so integration tests against a real database cannot run until one is supplied.
- Vercel deploy uses `vercel.json`; `PG_POOL_MAX` defaults to 1 on Vercel.

---

## 9. Recommended immediate sequence

1. **Fix the two correctness issues in the existing flow** (transactional order creation + unique index; confirmation only from `review`).
2. **Add the admin payments screen** that consumes the existing API — highest visible value, lowest risk.
3. **Introduce the provider interface** and move YOUPI behind it, with a mock provider and tests.
4. **Add the additive schema** for schedules, observations, reconciliation, refunds, ledger.
5. **Build milestone checkout**, then the reconciliation workspace.
6. **Harden and regression-test** before enabling any real-money automation.

See `PAYMENT_INTEGRATION_PLAN.md`, `DATABASE_CHANGE_PLAN.md`, and `SECURITY_THREAT_MODEL.md`.
