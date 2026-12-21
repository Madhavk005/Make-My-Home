# YOUPI Local Integration — Grounded Plan and Runbook

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Branch:** `feature/youpi-local-payment-integration`
**Scope:** local development and staging rehearsal. Real-money collection still requires the production checklist in `DEPLOYMENT.md` and a supervised first payment.
**Companions:** `docs/PAYMENT_INTEGRATION_PLAN.md` (strategy), `docs/DATABASE_CHANGE_PLAN.md` (schema rationale), `youpi-pg/README.md` (gateway).

This document is written against the repository as it actually is. Every file path, column and command below was checked on this Mac; assumptions are marked **UNVERIFIED**.

---

## 0. Status at a glance

| Item | State |
|---|---|
| Branch | `feature/youpi-local-payment-integration` (created from `main` at `8ea4f95`) |
| Typecheck | passes (`npm run typecheck`) |
| Unit tests | 52/52 pass (`npm test`) |
| Lint | passes, 4 pre-existing warnings in unrelated scripts |
| Migrations 001–013 | apply cleanly in order on a fresh Postgres database (verified) |
| End-to-end flow | verified against Postgres: split → open stage → pay → webhook → admin confirm → convert |
| Live local gateway run | verified 13 Dec 2026 against `youpi-pg` (checkout → UTR → signed webhook → admin confirm → order `confirmed`) |
| Production storefront | `https://makemyhome.shop` |
| Live site | untouched; no deploy, no merge |

> The milestone-gating (§4.1), advance-allocation (§4.2) and gateway-default (§4.3) gaps are closed. See the notes in §4.

---

## 1. What already exists (verified file map)

### Payment engine and gateway

| File | Role |
|---|---|
| `src/lib/payment-core.ts` | Pure helpers: money in paise, status mapping, HMAC verification, schedule validation (`validateScheduleSplit`, `MAX_PAYMENT_SCHEDULES`). |
| `src/lib/payments/types.ts` | Provider-independent contracts (`PaymentProvider`, `CreatePaymentInput`, `ProviderPayment`). |
| `src/lib/payments/provider.ts` | Provider registry: `PAYMENT_PROVIDER=mock` locally, otherwise YOUPI. Refuses `mock` in production. |
| `src/lib/payments/providers/mock.ts` | Deterministic in-memory provider for tests. **Not** a browser checkout. |
| `src/lib/youpi.ts` | Server-only YOUPI client: create session, read session, verify webhook. |
| `src/lib/payment-schedules.ts` | Schedule CRUD, balance summary, payable lookup, settlement, `replaceSchedules`. |
| `src/lib/quote-payments.ts` | Quote loading, order creation (advisory lock + unique index), start/resume payment, webhook application, admin confirmation. |

### Routes and UI

| File | Role |
|---|---|
| `src/app/(site)/quote/[token]/page.tsx` | Customer quotation page; shows approved total, paid, remaining, schedules. |
| `src/components/quote-payment.tsx` | Milestone radio list, amount due, pay button, polling. |
| `src/app/api/quotes/[token]/route.ts` | Public status endpoint (token is the capability). |
| `src/app/api/quotes/[token]/pay/route.ts` | Starts a payment for `{ scheduleId }`; amount always read from the DB. |
| `src/app/api/webhooks/youpi/route.ts` | Signed webhook, raw-body HMAC, delivery dedupe. |
| `src/app/api/admin/schedules/route.ts` | `GET`/`PUT` the milestone split (main-admin only for writes). |
| `src/app/api/admin/schedules/[id]/enable/route.ts` | `POST { enquiryId, enabled }` opens or closes one construction stage for payment. |
| `src/app/api/admin/payments/route.ts` | Admin payment list. |
| `src/app/api/admin/payments/[id]/confirm/route.ts` | Admin "money received" decision (main-admin only when configured). |
| `src/components/admin-schedule-editor.tsx` | Admin split editor plus per-stage open/close controls. |
| `src/components/admin-payments.tsx`, `src/app/admin/(protected)/payments/` | Admin finance list with the confirm action. |

### Database

| File | Role |
|---|---|
| `database/migrations/005_add_quote_checkout.sql` | Quote token/amount/approval. |
| `database/migrations/007_add_quote_payments.sql` | Payment columns, webhook dedupe table, one-open-attempt index. |
| `database/migrations/008_add_payment_schedules.sql` | **New:** `payment_schedules`, paise columns, one order per enquiry, one open attempt per milestone. |
| `database/migrations/009_gate_payment_schedules.sql` | **New:** `enabled_at`/`enabled_by` per-stage authorisation and the reconciliation backfill. |

`npm run db:migrate` (`scripts/migrate.ts`) applies every `database/migrations/*.sql` in filename order and records it in `schema_migrations`. Both new migrations are additive.

---

## 2. Architecture: one engine, two schedules

```
Customer checkout (/quote/:token)
        │  POST /api/quotes/:token/pay { scheduleId }
        ▼
Payment core (src/lib/quote-payments.ts)
  • amount comes from payment_schedules, never the request body
  • one order per enquiry, one open attempt per milestone
        │
        ▼
PaymentProvider (src/lib/payments/provider.ts)
  ├── mock  (local tests)
  └── youpi (local gateway :6100)
        │
        ▼
YOUPI V2 (SQLite, manual UPI)  ──signed webhook──▶  /api/webhooks/youpi
        │                                              │
        │                                              ▼
        └── status polling ───────────────────▶  payments + payment_schedules
                                                       │
                                                       ▼
                                          Admin confirms money in bank
                                          (/admin/payments/:id/confirm)
```

**The only difference between full and milestone payment is the number of rows in `payment_schedules`.** Full payment = one `full` schedule. Milestone payment = N schedules. Everything downstream (order, attempt, webhook, ledger, admin confirmation) is identical.

---

## 3. Financial rules

### Worked example (the one we implement and test)

| | Amount |
|---|---|
| Approved quotation | ₹25,00,000 |
| Previously reconciled | ₹2,00,000 |
| **Outstanding** | **₹23,00,000** |

Option A — one payment of ₹23,00,000 (a single pending schedule, or the remaining balance of the split).

Option B — milestones:

| Stage | Amount | State in the example |
|---|---|---|
| Booking | ₹2,00,000 | already settled |
| Foundation | ₹3,00,000 | pending |
| Structure | ₹7,00,000 | pending |
| Roofing | ₹4,00,000 | pending |
| Finishing | ₹5,00,000 | pending |
| Handover | ₹4,00,000 | pending |
| **Total** | **₹25,00,000** | **₹23,00,000 payable** |

### Invariants (must hold on every write)

1. `sum(payment_schedules.amount_paise) = round(enquiries.quote_amount * 100)`.
2. `sum(paid schedules) = sum(payments.status = 'paid')` — reconciliation invariant, checked nightly.
3. A customer can only start a payment for a schedule that is **pending**, **enabled**, and belongs to their quotation token.
4. The amount is read from the schedule row; a request body may only name `scheduleId`.
5. Money already received is never silently re-billed: paid amounts are allocated to the earliest schedules.
6. Settlement is explicit. A webhook, UTR, redirect or screenshot never sets `paid` by itself; an authorised admin confirms the bank credit.
7. Changing a split is refused once any payment is open or settled — except for the controlled advance case in §4.2.

---

## 4. Gaps found and how they were closed

These were real defects against the stated requirements. Each section below records the
original defect and the fix that is now in the working tree.

### 4.1 Milestones are not gated per stage — **closed**

`findPayableSchedule()` and the customer UI treat **every** `pending` schedule as payable. The requirement is that an administrator enables a milestone when its construction stage becomes eligible.

Today a customer can select "Handover ₹4,00,000" on day one.

**Fix — migration 009 (additive):**

```sql
-- database/migrations/009_gate_payment_schedules.sql
ALTER TABLE payment_schedules
  ADD COLUMN IF NOT EXISTS enabled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS enabled_by TEXT;

-- Existing pending schedules on already-approved quotations stay payable.
UPDATE payment_schedules
   SET enabled_at = COALESCE(enabled_at, created_at)
 WHERE status = 'pending'
   AND enabled_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_payment_schedules_payable
  ON payment_schedules(enquiry_id, sequence)
  WHERE status IN ('pending', 'overdue') AND enabled_at IS NOT NULL;
```

**Code changes:**

- `findPayableSchedule()`: add `AND enabled_at IS NOT NULL`.
- `loadScheduleSummary().nextSchedule`: same filter.
- `startQuotePayment()`: reject a schedule with `enabled_at IS NULL` (`SCHEDULE_NOT_ENABLED`, 409).
- `src/app/api/admin/schedules/[id]/enable/route.ts` (new): `POST` `{ enabled: boolean }`, main-admin only, writes `audit_logs`.
- `AdminScheduleEditor`: toggle per milestone, disabled once a payment is open.
- `quote-payment.tsx`: render non-enabled milestones as "Awaiting stage approval", not selectable.
- `src/lib/payment-schedules.ts`: add `setScheduleEnabled()`.

**Why a column, not a status:** `status` already means settlement (`pending/paid/overdue/waived`). Gating is an authorisation fact, so it needs its own timestamp and actor for the audit trail.

**Implemented:** `database/migrations/009_gate_payment_schedules.sql` adds `enabled_at`/`enabled_by`,
`findPayableSchedule()`, `loadScheduleSummary()` and `startQuotePayment()` all filter on it,
`setScheduleEnabled()` is the only writer, `POST /api/admin/schedules/[id]/enable` is the
main-admin route, and both the customer page and `AdminScheduleEditor` render closed stages as
non-payable. `replaceSchedules()` opens the earliest unsettled stage automatically.

### 4.2 The ₹2,00,000 advance case is currently impossible — **closed**

`replaceSchedules()` used to refuse to save a split when any payment was `paid`, so an admin could not express "₹25,00,000 total, ₹2,00,000 already reconciled, here is the remaining plan".

**Fix — allocate paid money, do not refuse:**

1. In the transaction, compute `alreadyPaidPaise = sum(payments.amount_paise where status='paid')` for the enquiry (fall back to `round(amount*100)` for legacy rows).
2. If `alreadyPaidPaise > 0`:
   - insert a settled schedule `sequence = 1`, `milestone_key = 'advance'`, `label = 'Advance received'`, `amount_paise = alreadyPaidPaise`, `status = 'paid'`, `paid_at = now()`;
   - require the admin's milestones to sum to `quoteTotal − alreadyPaidPaise`.
3. If `alreadyPaidPaise = 0`, require the milestones to sum to `quoteTotal` (current behaviour).
4. Refuse only when a payment is **open** (`pending`/`review`), not when it is settled.

**Worked example result:** `Advance received ₹2,00,000 (paid)` + Foundation ₹3,00,000 + Structure ₹7,00,000 + Roofing ₹4,00,000 + Finishing ₹5,00,000 + Handover ₹4,00,000 = ₹25,00,000, outstanding ₹23,00,000. This matches the requested schedule exactly.

`validateScheduleSplit()` keeps its current contract (sum must equal the passed total); the caller passes the **remaining** total when an advance exists. Add a unit test for both branches.

**Implemented:** `replaceSchedules()` inserts a settled `advance` schedule for money already
received and validates the new milestones against the remaining total. It still refuses to save
while a payment is **open**, because changing the plan under a customer mid-payment is unsafe.
`tests/payment-schedules.test.ts` covers both branches.

### 4.3 `YOUPI_API_URL` pointed at the wrong port — **closed**

`src/lib/youpi.ts` defaulted to `http://localhost:7000`, and `.env.example` repeated it. `7000` is the **checkout portal**; the REST API is `6100`.

**Implemented:** the default in `getYoupiConfig()`, `.env.example` and `scripts/check-env.ts` is now `http://localhost:6100`. `DEPLOYMENT.md` explains that production must use the public HTTPS gateway origin.

### 4.4 The mock provider cannot drive a browser checkout

`mockProvider.createPayment()` returns `https://mock.youpi.local/checkout/...`, which does not resolve, and its store is per-process memory (lost on HMR/restart).

- **For unit/integration tests:** fine as-is.
- **For the milestone-1 browser demo:** use the real local YOUPI gateway (§6). If a gateway-free demo is needed later, add a dev-only `/dev/mock-checkout/[id]` page guarded by `NODE_ENV !== "production"` that can submit a UTR or fail the session through a dev-only endpoint. Do **not** put that route behind a public flag.

### 4.5 Migration 008 backfill is only correct for fully-paid legacy orders — **closed**

For a legacy `pending` order that already has a `paid` payment, the backfill creates one `pending` schedule for the full amount and marks nothing paid, so the quote page would show the full amount due again.

**Implemented:** migration 009 ends with a reconciliation pass. A `pending`/`overdue` schedule is
marked paid only when the settled payments attached to it already cover its full `amount_paise`,
so a partial receipt is never displayed as a fully paid stage. The pass is idempotent and safe to
re-run on every deploy.

Add a reconciliation check to `npm run db:migrate` output or a script: `sum(paid schedules) = sum(paid payments)` per enquiry. **Not implemented** — the per-schedule cover rule above makes the invariant hold on fresh databases, but a standalone audit query is still worth adding.

---

## 5. Local environment setup (macOS)

### 5.1 Make My Home

`.env.local` currently has Sanity keys only, so `src/lib/db.ts` throws `DATABASE_URL is not configured` at runtime. Add:

```dotenv
# --- Local database (dedicated, never production) ---
DATABASE_URL=postgresql://localhost:5432/mmh_youpi_local

# --- Local YOUPI ---
PAYMENTS_ENABLED=true
PAYMENT_PROVIDER=youpi            # use "mock" only for tests
YOUPI_API_URL=http://localhost:6100
YOUPI_MERCHANT_ID=00000000-0000-0000-0000-000000000001
YOUPI_MERCHANT_API_KEY=mk_live_...   # rotate in the merchant admin (§5.3)
YOUPI_WEBHOOK_SECRET=...             # the merchant's webhook signing secret
YOUPI_METHOD=MANUAL_UPI
YOUPI_REQUEST_TIMEOUT_MS=15000
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

Create and migrate the database:

```bash
cd "$HOME/Desktop/Make My Home"
createdb mmh_youpi_local
DATABASE_MIGRATION_URL=postgresql://localhost:5432/mmh_youpi_local npm run db:migrate
```

Expected tail: `001…013` applied.

> `mmh_youpi_local` is a scratch DB created for this work. The existing `mmh_payment_test*` DBs belong to other experiments — leave them alone.

### 5.2 YOUPI gateway

The submodule is already installed (`youpi-pg/node_modules`, `data/youpi_pg.sqlite` seeded on 12 Nov). Start it:

```bash
cd "$HOME/Desktop/Make My Home/youpi-pg"
npm install          # idempotent; safe to re-run
npm run dev
```

Documented services:

| Service | Port | URL |
|---|---|---|
| Control Center | 8090 | http://localhost:8090 |
| Merchant Admin | 6001 | http://localhost:6001 |
| Payment REST API | 6100 | http://localhost:6100 |
| Checkout Portal | 7000 → **7001 here** | http://localhost:7001 |
| Demo Store | 5000 | http://localhost:5000 |

**Port 7000 is taken on this Mac** by ControlCenter (AirPlay Receiver). Edit `youpi-pg/.env`:

```dotenv
CHECKOUT_PORTAL_PORT=7001
BASE_CHECKOUT_URL=http://localhost:7001
# The localhost runtime config hardcodes :7000 when generating checkout links.
# This override is what actually makes new sessions point at :7001.
CHECKOUT_PUBLIC_URL=http://localhost:7001
YOUPI_ALLOWED_ORIGINS=http://localhost:3000
YOUPI_ALLOWED_RETURN_ORIGINS=http://localhost:3000
YOUPI_ALLOW_PRIVATE_WEBHOOKS=true
```

`YOUPI_ALLOW_PRIVATE_WEBHOOKS=true` is required because the merchant webhook URL points at loopback (`localhost:3000`); the gateway blocks private webhook targets by default as an SSRF guard. `YOUPI_ALLOWED_RETURN_ORIGINS` must contain the exact storefront origin or `POST /api/v1/payments` returns `400 returnUrl origin is not allowlisted`.

`MANUAL_UPI` skips the observer-health check in this build (`payments.routes.js`), so no Android/Gmail observer is needed for the local milestone. A normal `UPI` session would require a healthy observer heartbeat.

### 5.3 Merchant credentials

The seeded merchant is `00000000-0000-0000-0000-000000000001` ("YOUPI Demo Store") with receiving account `merchant@upi`. Its `webhook_secret` is stored encrypted (`enc:v1:…`) and its API key is stored only as a scrypt hash, so neither can be read from SQLite.

The Merchant Admin UI at http://localhost:6001 handles this, but its API routes need the admin bearer token, and the UI expects you to paste it into session storage. For scripted setup, use the token the gateway wrote to `youpi-pg/data/.secrets/admin_api_token`:

```bash
cd "$HOME/Desktop/Make My Home/youpi-pg"
TOKEN=$(cat data/.secrets/admin_api_token)
MID=00000000-0000-0000-0000-000000000001

# 1. Point the merchant webhook at the storefront
curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"merchantId\":\"$MID\",\"webhookUrl\":\"http://localhost:3000/api/webhooks/youpi\"}" \
  http://localhost:6100/api/v1/admin/merchant-settings

# 2. Rotate the merchant API key — the mk_live_… value is returned once
curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"merchantId\":\"$MID\"}" \
  http://localhost:6100/api/v1/admin/merchant-key/rotate

# 3. Rotate the webhook secret — the whsec_… value is returned once
curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"merchantId\":\"$MID\"}" \
  http://localhost:6100/api/v1/admin/webhook-secret/rotate
```

Put the returned values into `.env.local` (local only; never commit them):

```dotenv
YOUPI_API_URL=http://localhost:6100
YOUPI_MERCHANT_ID=00000000-0000-0000-0000-000000000001
YOUPI_MERCHANT_API_KEY=mk_live_…
YOUPI_WEBHOOK_SECRET=whsec_…
PAYMENTS_ENABLED=true
PAYMENT_PROVIDER=youpi
```

Restart `next dev` after changing `.env.local`. `npm run env:check` should then report no missing YOUPI values.

The API rejects `POST /api/v1/payments` with `401 MISSING_MERCHANT_KEY` / `INVALID_MERCHANT_KEY` when the key does not match, so this step is mandatory.

### 5.4 Signature contract (verified against `youpi-pg/packages/core/src/webhook-engine.js`)

| Header | Value |
|---|---|
| `X-Gateway-Signature` | `sha256=HMAC_SHA256(secret, rawBody)` |
| `X-Gateway-Signature-V2` | `sha256=HMAC_SHA256(secret, "<timestamp>.<rawBody>")` |
| `X-Gateway-Timestamp` | epoch milliseconds used in V2 |
| `X-Gateway-Delivery-Id` | retry-stable delivery id (dedupe key) |
| `X-Gateway-Event` | `SUCCESS` / `MANUAL_REVIEW` / `FAILED` / `EXPIRED` / `CANCELLED` |

`src/lib/payment-core.ts` verifies V2 first, then V1, over the raw bytes. This matches.

---

## 6. Milestone 1 acceptance test

Goal: a local Make My Home checkout where the customer chooses full or milestone payment, a YOUPI payment request is generated, and the status is tracked correctly — without touching the live site.

### 6.1 Seed a quotation

```bash
psql -d mmh_youpi_local <<'SQL'
INSERT INTO customers (name, phone) VALUES ('Local Test', '9876543210');
INSERT INTO enquiries (reference, customer_name, customer_phone, status, quote_amount, quote_token, quote_reply, quote_approved_at)
VALUES ('ENQ-YOUPI-1', 'Local Test', '9876543210', 'quoted', 2500000.00,
        gen_random_uuid(), 'Local integration test', NOW());
SQL
```

Copy `quote_token`:

```bash
psql -d mmh_youpi_local -Atc "select quote_token from enquiries where reference='ENQ-YOUPI-1'"
```

### 6.2 Configure the split (admin)

Start the app (`npm run dev`), sign in to `/admin`, open the enquiry, and use the schedule editor:

- Advance received ₹2,00,000 (settled — see §4.2)
- Foundation ₹3,00,000
- Structure ₹7,00,000
- Roofing ₹4,00,000
- Finishing ₹5,00,000
- Handover ₹4,00,000

Expected: editor accepts, `GET /api/admin/schedules?enquiryId=…` returns six rows, the paid one is `paid`, the rest `pending`.

### 6.3 Pay as the customer

Open `http://localhost:3000/quote/<token>`:

1. Page shows approved ₹25,00,000, paid ₹2,00,000, remaining ₹23,00,000.
2. Select Foundation (or, after §4.1, only the enabled milestone).
3. Click Pay → `POST /api/quotes/<token>/pay` → `201` with `checkoutUrl` on `http://localhost:7001/checkout/...`.
4. Checkout shows the UPI QR / UPI id `merchant@upi`.
5. Submit a test UTR (e.g. `123456789012`).
6. YOUPI records `MANUAL_REVIEW` and posts the signed webhook.

Expected in the DB:

```sql
select status, gateway_status, utr, schedule_id, amount_paise
  from payments order by created_at desc limit 1;
-- review | MANUAL_REVIEW | 123456789012 | <foundation schedule> | 30000000

select sequence, label, amount_paise, status from payment_schedules order by sequence;
-- 1 Advance received 20000000 paid
-- 2 Foundation       30000000 pending   ← payment is in review, not paid
-- …
```

The quote page shows "Payment is being verified" and polls every 10 s. **It must not show "paid"** — manual UPI is never auto-settled.

**Customer sign-in at the gateway (required before a session activates).** YOUPI will not activate a UPI session until a gateway customer is bound to it, so the served checkout page asks the payer to sign in with a WhatsApp OTP. Locally the Berry/WhatsApp dispatcher is unconfigured, so set `YOUPI_EXPOSE_DEV_OTP=true` in `youpi-pg/.env` and restart the gateway; the OTP is then returned as `devOtp` by `POST /api/v1/customer/send-otp` instead of being delivered. In production that flag must stay off and YOUPI's WhatsApp delivery must be configured, or the storefront needs a token handoff so a customer already signed in on `makemyhome.shop` is not asked to create a second account. This is a product decision, not a code defect.

**API-only runs:** a session created by `POST /api/quotes/<token>/pay` stays `INITIATED` until the browser binds a device/customer, and `manual-utr` only accepts `ACTIVE` or `MANUAL_REVIEW`. In the browser this happens automatically. When driving the flow with `curl`, either complete the gateway sign-in and `POST /api/v1/checkout/<id>/bind-customer`, or activate the session with the admin token first:

```bash
TOKEN=$(cat youpi-pg/data/.secrets/admin_api_token)
curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{}' "http://localhost:6100/api/v1/checkout/<paymentId>/retry-new-payment"
# → {"status":"ACTIVE", ...}

curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"utr":"MW1234567890"}' "http://localhost:6100/api/v1/checkout/<paymentId>/manual-utr"
# → {"status":"PENDING_VERIFICATION", ...}
```

The admin token also satisfies the checkout device guard, so no device key pair is needed.

### 6.4 Admin confirms

`/admin` → the enquiry → **Confirm money received**. Expected:

- payment `paid`, `confirmed_at` set;
- Foundation schedule `paid`;
- order `processing` (not `confirmed`, because ₹20,00,000 is still outstanding);
- enquiry stays `quoted`;
- `audit_logs` row `settle_payment` with `fullySettled: false`.

Repeat for the remaining milestones. On the last one, the order becomes `confirmed`, the enquiry becomes `converted`, and the page shows "Payment received".

### 6.5 Negative tests

| Test | Expected |
|---|---|
| Pay twice / refresh | Same session returned (idempotent on `orderId`), no second charge |
| Pay a schedule from another quotation | `409 SCHEDULE_NOT_PAYABLE` |
| Pay a paid schedule | `409 SCHEDULE_SETTLED` |
| Tamper amount in the body | Ignored — amount comes from the schedule |
| Duplicate webhook delivery | `200 { duplicate: true }`, no second settlement |
| Wrong amount / order / currency in a signed webhook | Logged, payment unchanged |
| Gateway returns a different amount/order than requested on create | `502 GATEWAY_MISMATCH`, nothing persisted |
| Unsigned or tampered webhook | `401` |
| Non-main admin changes the split | `403` when `MAIN_ADMIN_EMAIL` is set |
| Overpayment | Impossible by construction; verify no pending schedule exceeds the remaining balance |

---

## 7. API contracts

### `POST /api/quotes/[token]/pay`

Request: `{ "scheduleId"?: string }` (optional; defaults to the next payable schedule).
Response `201`:

```json
{ "checkoutUrl": "http://localhost:7001/checkout/…",
  "paymentId": "…", "status": "pending",
  "scheduleId": "…", "amountPaise": 30000000 }
```

Errors: `404` invalid token, `409` `ALREADY_PAID` / `SCHEDULE_NOT_PAYABLE` / `SCHEDULE_SETTLED` / `PAYMENT_AWAITING_VERIFICATION`, `429` rate limit, `503` gateway unavailable.

### `GET /api/quotes/[token]`

Returns `paidAmount`, `outstandingAmount`, `nextScheduleId`, `schedules[]`, and the latest `payment` (`status`, `amountPaise`, `scheduleId`, `scheduleLabel`, `utr`, `confirmedAt`). No customer PII.

### `GET|PUT /api/admin/schedules`

`GET ?enquiryId=<uuid>` → `{ quoteAmount, quoteAmountPaise, schedules[], editable }`.
`PUT` → `{ enquiryId, schedules: [{ label, amountPaise, dueDate? }] }`; main-admin only; `409 PAYMENT_IN_PROGRESS` while a payment is open. Money already received becomes a settled `Advance received` milestone and the new milestones must sum to the remainder.

### `POST /api/webhooks/youpi`

Raw-body HMAC, `X-Gateway-Delivery-Id` dedupe, amount/order/currency binding, `MANUAL_REVIEW` never marks paid. Returns `200` for duplicates so YOUPI stops retrying, `500` on transient DB failure so it retries.

---

## 8. Security rules

- Merchant API key and webhook secret are server-only; never in client bundles or logs.
- The quote token is the capability. It is a UUID; do not log it in analytics.
- Rate limits exist on quote read/pay (60/10 per minute per IP) and admin routes (60/min).
- Payment confirmation and split changes are main-admin only when `MAIN_ADMIN_EMAIL` is set.
- Every financial state change writes `audit_logs`.
- Amounts are integer paise; no floats in the decision path.
- `PAYMENT_PROVIDER=mock` is refused in production.
- Local YOUPI is experimental software. Do not enable real-money collection, do not expose the gateway publicly, and do not treat a local success as production approval.

---

## 9. Phase plan

| Phase | Work | Files |
|---|---|---|
| **1 — done** | Full + milestone checkout against local YOUPI, status tracking | `quote-payments.ts`, `quote-payment.tsx`, routes |
| **2 — done** | Per-stage enablement + audit | migration 009, `payment-schedules.ts`, admin routes/UI |
| **3 — done** | Advance allocation | `replaceSchedules`, unit tests |
| **4 — done** | Admin finance dashboard | `/admin/(protected)/payments`, confirm route |
| 5 | Reconciliation import (bank statement) and matching | `src/lib/payments/reconciliation.ts`, admin routes |
| 6 | Receipts and refunds | `receipts.ts`, `refunds.ts`, printable route |
| 7 | Hardening and staging rehearsal | tests, load/concurrency, threat-model review |

### Agent prompts

Phases 1–4 are complete; prompts A and B are kept as a record of the work and are no longer
needed. Prompt C is still valid for the first supervised gateway run.

**Prompt A — gate milestones**

> In `/Users/madhavkohli/Desktop/Make My Home`, add migration `database/migrations/009_gate_payment_schedules.sql` exactly as specified in `docs/YOUPI_LOCAL_INTEGRATION.md` §4.1. Then update `src/lib/payment-schedules.ts` so `findPayableSchedule` and `loadScheduleSummary` require `enabled_at IS NOT NULL`, add `setScheduleEnabled()`, add `POST /api/admin/schedules/[id]/enable` (main-admin only, audit log), update `src/components/admin-schedule-editor.tsx` with a per-milestone enable toggle, and make non-enabled milestones non-selectable in `src/components/quote-payment.tsx`. Add unit tests. Run `npm run typecheck` and `npm test`.

**Prompt B — advance allocation**

> Implement §4.2 of `docs/YOUPI_LOCAL_INTEGRATION.md` in `src/lib/payment-schedules.ts#replaceSchedules`: when settled money exists, insert a settled `advance` schedule and require the new milestones to sum to `quoteTotal − alreadyPaidPaise`; refuse only for open payments. Add tests for 25L/2L → 23L and for a fully-paid quote. Do not change the public API response shape.

**Prompt C — local gateway smoke test**

> Start `youpi-pg` on ports 6100/6001/7001/8090 with `YOUPI_ALLOW_PRIVATE_WEBHOOKS=true`, create a merchant webhook to `http://localhost:3000/api/webhooks/youpi`, rotate the merchant API key, and run the §6 acceptance test end to end. Record the exact commands, the returned `paymentId`/`checkoutUrl`, the webhook delivery id, and the DB rows before and after admin confirmation.

---

## 10. Open questions to verify locally (do not assume)

1. **Concurrency:** YOUPI uses a single-slot FIFO queue per receiving account. Two customers paying at once may queue. Test two sessions and record behaviour.
2. **Checkout embedding:** we redirect the full page, so iframe CSP is not exercised. If we later embed, verify `YOUPI_ALLOWED_ORIGINS`.
3. **Observer-free manual UPI:** `MANUAL_UPI` skips the health check in this build; confirm the checkout still renders a QR with no observer paired.
4. **Missing / duplicate / delayed bank alerts:** with manual UPI the shop confirms from the bank statement, so a missing alert must leave the payment in `review`, never `paid`. Test by stopping the gateway after the UTR is submitted.
5. **Refunds:** not implemented; `payments.status` has `refunded` but no flow. Out of scope for milestone 1.
6. **Android observer compatibility:** not needed for manual UPI; required only if we later switch to automatic `UPI` reconciliation.

---

## 11. Command cheat-sheet

```bash
# branch
cd "$HOME/Desktop/Make My Home"
git switch feature/youpi-local-payment-integration

# database
createdb mmh_youpi_local
DATABASE_MIGRATION_URL=postgresql://localhost:5432/mmh_youpi_local npm run db:migrate

# gateway
cd youpi-pg && npm install && npm run dev

# app
cd "$HOME/Desktop/Make My Home" && npm run dev

# checks
npm run typecheck
npm test

# ports
lsof -nP -iTCP:6001 -iTCP:6100 -iTCP:7000 -iTCP:7001 -iTCP:8090 -sTCP:LISTEN

# payment state
psql -d mmh_youpi_local -c \
  "select p.status, p.gateway_status, p.utr, s.label, p.amount_paise
     from payments p left join payment_schedules s on s.id = p.schedule_id
    order by p.created_at desc limit 5;"
```

---

## 12. Direct SBI UPI Intent path (replaced YOUPI-PG on 2026-12-21)

The YOUPI-PG gateway integration described in this historical runbook has been removed. The quote checkout now offers **direct SBI UPI Intent** payments only and never calls YOUPI or any third-party gateway:

- **Env:** `NEXT_PUBLIC_UPI_VPA` + `NEXT_PUBLIC_UPI_PAYEE_NAME` (public merchant identifiers; validated server-side; blank hides direct UPI). No gateway credentials, webhook secret or provider adapter are used.
- **Routes/UI:** `POST /api/quotes/[token]/direct-upi`, `POST .../direct-upi/[paymentId]/utr`, `POST .../direct-upi/[paymentId]/cancel`; customer UI in `src/components/quote-payment.tsx` (Pay Now, Android generic UPI handoff, iOS/desktop fallback link, copy UPI ID, desktop QR fallback, UTR/RRN form, cancel/clarification). The legacy `/api/quotes/[token]/pay` and `/api/webhooks/youpi` routes were removed.
- **Storage:** `payments.provider = 'direct_upi'`, `method = 'UPI_INTENT'`; URI stored in `checkout_url`, unique attempt reference in `provider_order_id`; merchant VPA/payee snapshot on `payments`. Migration `019_direct_sbi_upi.sql` also adds append-only `direct_upi_bank_credits`.
- **Payment truth:** UTR submission moves the attempt to `review` only. An authorised admin (`payments:verify`) verifies exact amount/INR/UTR/SBI bank reference/transaction date/evidence in **Admin → Payments → Direct SBI UPI verification queue**. The legacy `/api/admin/payments/[id]/confirm` route and gateway confirmation helper were removed; only this evidence-backed queue can mark a payment paid.
- **Generic settlement/reconciliation retained:** direct-UPI credits are recorded in `direct_upi_bank_credits` and are not fabricated settlement batches; generic settlement and reconciliation records remain available for finance reporting.
- **Production activation:** `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` remains `false` and keeps its legacy name as the activation gate. Direct UPI awaits SBI merchant/VPA approval and real-bank supervised testing.

See `docs/DIRECT_SBI_UPI_IMPLEMENTATION.md` for the full design, admin runbook, 17-scenario test map and SBI onboarding checklist.
