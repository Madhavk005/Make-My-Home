# Make My Home — Payment Integration Plan

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Companion to:** `ARCHITECTURE_AUDIT.md`  
**Goal:** evolve the existing manual-UPI quote checkout into a provider-independent construction-payment system without disturbing the live storefront.

---

## 1. Design principles

1. **Make My Home owns the financial truth.** Customers, quotations, orders, schedules, payments and ledger stay in this database.
2. **YOUPI is an adapter, not the system of record.** It collects and observes; it never authorizes settlement.
3. **Additive only.** No destructive rewrites of the working quote flow. Feature-flag new behaviour.
4. **Money in integer paise.** Existing `NUMERIC(12,2)` stays for display/backward compatibility; new columns are `BIGINT` paise.
5. **One database transaction per financial state change.**
6. **No browser event, redirect, screenshot, SMS, CSV, or webhook alone creates a settled payment.** Reconciliation is an explicit, audited act.
7. **Every sensitive action writes an audit record.**

---

## 2. Target module layout (adapted to this repo)

This repository is a single Next.js app, not the multi-app monorepo in the strategy document. Do **not** restructure it into `apps/*` and `packages/*`. Adapt the same boundaries inside `src/lib/payments/`.

```
src/lib/payments/
├── types.ts                 # PaymentStatus, ProviderId, provider contracts
├── provider.ts              # PaymentProvider interface + registry
├── providers/
│   ├── mock.ts              # deterministic test provider
│   └── youpi.ts             # adapter over existing src/lib/youpi.ts
├── service.ts               # create/resume attempt, state transitions
├── schedules.ts             # milestone schedules and balances
├── reconciliation.ts        # statement import, matching, approval
├── ledger.ts                # immutable financial entries
├── receipts.ts              # receipt numbering and rendering data
├── refunds.ts               # refund requests and independent confirmation
└── validation.ts            # server-side amount/reference invariants

src/app/api/
├── quotes/[token]/pay/route.ts          # existing, extended for scheduleId
├── quotes/[token]/route.ts              # existing, extended with balances
├── webhooks/youpi/route.ts              # existing, hardened
├── admin/payments/route.ts              # existing list
├── admin/payments/[id]/route.ts         # NEW detail
├── admin/payments/[id]/confirm/route.ts # existing
├── admin/payments/[id]/refund/route.ts  # NEW
├── admin/reconciliation/route.ts        # NEW import/list
├── admin/reconciliation/[id]/match/route.ts # NEW approve/reject match
├── admin/schedules/route.ts             # NEW
└── admin/receipts/[paymentId]/route.ts  # NEW printable receipt

src/app/admin/(protected)/finance/
├── page.tsx                 # overview
├── payments/page.tsx        # all transactions + filters
├── payments/[id]/page.tsx   # detail, evidence, actions
├── reconciliation/page.tsx  # import + workspace
├── schedules/page.tsx       # milestone dues
├── refunds/page.tsx
└── receipts/page.tsx
```

Keep `src/lib/youpi.ts` as the low-level HTTP client. The adapter wraps it; business code never imports it directly after Phase 3.

---

## 3. Provider contract

```ts
export type ProviderId = "mock" | "youpi";

export type ProviderPayment = {
  providerPaymentId: string;
  providerOrderId: string;
  amountPaise: number;
  currency: "INR";
  status: ProviderStatus;
  method: string;
  checkoutUrl?: string;
  settlementState?: "NOT_RECONCILED" | "RECONCILED";
  utr?: string;
};

export interface PaymentProvider {
  readonly id: ProviderId;
  isAvailable(): boolean;
  createPayment(input: CreatePaymentInput): Promise<ProviderPayment>;
  getPayment(providerPaymentId: string): Promise<ProviderPayment | null>;
  cancelPayment?(providerPaymentId: string): Promise<void>;
  verifyWebhook(input: RawWebhook): boolean;
  parseWebhook(rawBody: string): ProviderWebhookEvent;
}
```

Rules:

- `createPayment` is idempotent on `providerOrderId`.
- Amounts cross the boundary in paise.
- Webhook parsing happens only after signature verification.
- Reconciliation is **not** a provider method in v1. Statement matching is internal. A future provider with an authoritative settlement API can add `fetchSettlement()` behind a capability flag.

---

## 4. Phased execution

### Phase 0 — Baseline (done)

- Audit documents produced.
- Existing flow understood and tested.

### Phase 1 — Correctness fixes to the live flow (small, safe)

| Change | File | Reason |
|---|---|---|
| Wrap `startQuotePayment` order/attempt writes in one transaction | `src/lib/quote-payments.ts` | Prevent double open attempts |
| Add unique index `orders(enquiry_id)` | new migration | Prevent duplicate orders under race |
| Confirm only from `review` (or explicitly allowed states) | `confirmPayment` | Prevent verifying a failed/expired claim |
| Validate webhook `currency === "INR"` | `applyYoupiWebhook` | Amount alone is insufficient |
| Compare webhook `orderId` with `orders.gateway_order_id` | `applyYoupiWebhook` | Bind event to the expected order |
| Validate `enquiryId` query param as UUID | `GET /api/admin/payments` | Avoid 500 on malformed input |
| Fix admin dashboard `session.expires_at` | admin dashboard | Metrics currently silently empty |

Deliverable: no schema-breaking changes; all existing tests pass plus new tests.

### Phase 2 — Payment core + mock provider

- Add `src/lib/payments/types.ts`, `provider.ts`, `providers/mock.ts`.
- Add the additive schema in `DATABASE_CHANGE_PLAN.md` (schedules, observations, statements, reconciliations, refunds, ledger).
- Keep the existing `payments` table as the attempt/transaction record; add `amount_paise`, `schedule_id`, `settlement_state`, `provider_order_id`.
- Expand the local status model while preserving legacy values for old rows.
- Backfill `amount_paise = ROUND(amount * 100)`.
- Unit tests: amount invariants, status transitions, idempotency, schedule balances.

Deliverable: mock checkout works end-to-end in tests; production flow untouched behind `PAYMENT_CORE_V2=false`.

### Phase 3 — YOUPI adapter

- Implement `providers/youpi.ts` over `src/lib/youpi.ts`.
- Route `startQuotePayment` through `getProvider("youpi")`.
- Keep `MANUAL_UPI` semantics: `OBSERVED_SUCCESS`/`MANUAL_REVIEW` → `OBSERVED`/`RECONCILIATION_PENDING`; never `RECONCILED`.
- Add `payment_observations` rows for every webhook observation with source, verification level, UTR, raw payload, and delivery ID.
- Hardened webhook: body size, signature, delivery dedupe, currency, amount, order binding, status transition guard.

Deliverable: existing quote checkout still works, now through the abstraction; no real-money behaviour change.

### Phase 4 — Milestone-aware customer checkout

- Admin can split an approved quotation into a schedule:
  - Booking advance, foundation, structure, roofing, finishing, handover.
  - Each milestone: label, sequence, amount paise, due date, status.
- Validation: schedule total must equal quotation amount (allow an explicit final adjustment row).
- `/quote/[token]` shows:
  - Quotation number and approved total.
  - Settled amount, current milestone, amount due, remaining amount.
  - Payment history and receipt links.
- `POST /api/quotes/[token]/pay` accepts `scheduleId`; the server verifies:
  - schedule belongs to this quotation/order,
  - schedule is payable,
  - amount equals the schedule balance,
  - no other open attempt for that schedule.
- Full-payment mode remains available for quotations without a schedule.

Deliverable: milestone checkout behind `MILESTONE_PAYMENTS=true`.

### Phase 5 — Admin finance dashboard

Navigation group **Finance & Payments**:

| Screen | Contents |
|---|---|
| Overview | Collected, outstanding, observed, reconciled, refunds, overdue milestones |
| Transactions | All payments, search by reference/UTR/phone, status filters |
| Payment detail | Quotation, order, schedule, gateway evidence, observations, audit trail, confirm/reject |
| Pending | Open attempts and expired sessions |
| Observed | `OBSERVED_SUCCESS` / `RECONCILIATION_PENDING` with UTR |
| Reconciliation | CSV import, unmatched bank credits, suggested matches, approve/reject |
| Schedules | Milestone dues, overdue, per-customer balances |
| Refunds | Request, approve, independently confirm |
| Receipts | Issued receipts, printable view |
| Ledger | Immutable entries and running balances |
| Reports | Collections, outstanding, provider mix |
| Settings | Provider availability, read-only config summary (no secrets) |

Access:

- `finance:view` — read-only finance data.
- `finance:reconcile` — import statements and approve matches.
- `finance:refund` — request/approve refunds.
- `finance:admin` — settings and overrides.

For v1, map these to env allowlists (`FINANCE_EMAILS`, `MAIN_ADMIN_EMAIL`) rather than adding a role table. Add a role table only if multiple finance operators are needed.

Deliverable: finance team can operate without SQL.

### Phase 6 — Milestone automation

- Link schedules to project milestones.
- On reconciliation, update milestone status and customer dashboard.
- Compute outstanding/overdue nightly or on read.
- Notification hooks (email/WhatsApp) remain out of scope until explicitly approved.

### Phase 7 — Hardening and deployment

- Webhook forgery/replay/duplicate tests.
- Concurrent checkout test (two requests, one open attempt).
- Amount manipulation and schedule substitution tests.
- Statement duplicate/import tests.
- RBAC tests for every finance endpoint.
- Ledger integrity checks (sum of entries equals payment totals).
- Backup/restore drill.
- Independent security review and bank/regulatory sign-off before real-money automation.

---

## 5. API contracts to add

### `POST /api/quotes/[token]/pay`

```json
{ "scheduleId": "uuid-or-null" }
```

Server response unchanged plus `scheduleId`, `amountPaise`, `remainingPaise`.

### `GET /api/admin/payments/[id]`

Returns payment, order, quotation snapshot, schedule, observations, reconciliation, refunds, audit entries.

### `POST /api/admin/reconciliation/import`

Multipart or JSON CSV. Stores `bank_statements` + `bank_transactions` with source filename, operator, checksum, and row count. Rejects duplicate file checksum.

### `POST /api/admin/reconciliation/[transactionId]/match`

```json
{ "paymentId": "uuid", "decision": "match" | "unmatch", "notes": "..." }
```

Only `finance:reconcile`. A match creates `payment_reconciliations` and a `RECONCILED` ledger entry atomically. Unmatch is additive (reversal entry), never deletes history.

### `POST /api/admin/payments/[id]/refund`

```json
{ "amountPaise": 10000, "reason": "..." }
```

Creates `REFUND_PENDING`; a second authorized operator or independent bank evidence marks `REFUNDED`.

---

## 6. Status model

Keep legacy values readable, add new ones:

| New status | Meaning | Who sets it |
|---|---|---|
| `CREATED` | Request created locally | Service |
| `PENDING` | Awaiting customer payment | Service |
| `OBSERVED_SUCCESS` | Bank alert / gateway observation | Webhook |
| `RECONCILIATION_PENDING` | Observed but not statement-matched | Webhook/service |
| `RECONCILED` | Matched to imported bank statement | Finance operator |
| `FAILED` | Attempt failed | Provider/webhook |
| `EXPIRED` | Session expired | Provider/service |
| `REFUND_PENDING` | Refund initiated | Finance |
| `REFUNDED` | Refund independently confirmed | Finance |
| `PAID` | Legacy settled alias, retained for old rows | Migration only |

DB migration should replace the `payments.status` check constraint with the union of legacy + new values. Application code maps new states to legacy display labels where needed.

---

## 7. Feature flags

| Flag | Default | Purpose |
|---|---|---|
| `PAYMENTS_ENABLED` | `true` | Existing master switch |
| `PAYMENT_CORE_V2` | `false` | New service/provider path |
| `MILESTONE_PAYMENTS` | `false` | Milestone schedules in checkout |
| `FINANCE_DASHBOARD` | `false` | Admin finance navigation |
| `BANK_RECONCILIATION` | `false` | Statement import/match |
| `REFUNDS_ENABLED` | `false` | Refund workflow |

Rollout: enable in staging first, verify with mock provider, then YOUPI sandbox, then production with `MANUAL_UPI` only.

---

## 8. Test plan

### Unit (no database)

- Paise conversion and malformed amounts.
- Status transition matrix (every event × method × current state).
- Provider contract conformance for mock and YOUPI adapters.
- Webhook signature: valid, tampered body, wrong secret, missing header, V2 timestamp mismatch.
- Schedule balance math and over/under-payment rejection.
- Receipt numbering determinism.

### Integration (database required)

- Duplicate checkout under concurrency creates one open attempt.
- Duplicate webhook delivery applies once.
- Wrong amount / wrong currency / wrong order does not change state.
- Confirmation only from allowed states.
- Reconciliation match is idempotent and audited.
- Refund cannot exceed captured amount.
- RBAC: non-finance admin receives 403 on every finance mutation.
- Ledger sum invariant.

### Manual

- Customer pays ₹1 in YOUPI sandbox; UTR appears; finance reconciles.
- Expired session frees the quotation.
- Rejected payment allows retry.
- Receipt prints correctly.

---

## 9. Definition of done per phase

1. Files created/modified listed.
2. Architectural decisions explained.
3. Tests run and results reported.
4. Security concerns reported.
5. No production flag flipped without approval.
6. No claim of production readiness based on tests alone.

---

## 10. Addendum: direct SBI UPI Intent path (2026-12-21)

Direct SBI UPI Intent is now the only online collection path for approved quotation milestones. The YOUPI-PG gateway integration (checkout, webhook, provider adapter, `/api/quotes/[token]/pay` and legacy `/api/admin/payments/[id]/confirm`) has been removed:

- **Provider:** `direct_upi`; **method:** `UPI_INTENT`; **currency:** INR only.
- **Customer flow:** Pay Now → standard URI `upi://pay?pa=<VPA>&pn=<PAYEE>&am=<AMOUNT>&cu=INR&tr=<REFERENCE>&tn=<DESCRIPTION>` (amount/reference/description derived server-side) → Android generic UPI handoff or explicit iOS/desktop QR/copy-UPI-ID fallback → submit UTR/RRN → pending bank verification.
- **Merchant config:** public `NEXT_PUBLIC_UPI_VPA` and `NEXT_PUBLIC_UPI_PAYEE_NAME` validated server-side; no gateway credentials or private secrets in the URI. Missing/invalid config hides direct UPI.
- **No invented SBI/gateway APIs:** no automatic bank-credit or settlement API is assumed. An authorised operator (`payments:verify`) records exact bank-credit evidence (matched UTR, exact INR credited amount, SBI bank transaction reference, transaction date, statement/bank evidence) in the admin queue.
- **Logical states** map onto existing `payments.status`: `PENDING`→`pending`, `PENDING_VERIFICATION`→`review`, `PAID`→`paid`, `FAILED`→`failed`, `CANCELLED`→`failed` + `cancelled_at`, `REFUND_PENDING`→`paid` + open refund, `REFUNDED`→`refunded`.
- **Settlement:** migration `019_direct_sbi_upi.sql` adds `payments` direct-UPI columns and append-only `direct_upi_bank_credits` (exact amount/INR/unique payment-UTR-bank reference/immutable trigger). Verification is atomic/idempotent, reuses existing invoice/project/order settlement, and only the evidence-backed verification queue can mark a payment paid.
- **Refunds:** existing evidence-backed refund workflow; no auto-completion.
- **Activation:** `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` stays `false`; direct-UPI merchant/VPA approval with SBI is an external blocker.

Full architecture, runbook, env setup, limitations and production checklist: `docs/DIRECT_SBI_UPI_IMPLEMENTATION.md`.
