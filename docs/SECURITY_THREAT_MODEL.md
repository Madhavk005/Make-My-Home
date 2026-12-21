# Make My Home — Payment Security Threat Model

> **Historical document — 2026-12-21:** The YOUPI-PG gateway integration described here was removed on 2026-12-21. Direct SBI UPI with manual bank-credit verification is now the only online payment path. See [DIRECT_SBI_UPI_IMPLEMENTATION.md](./DIRECT_SBI_UPI_IMPLEMENTATION.md) and [BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md](./BANK_ACCOUNTS_AND_SETTLEMENT_RECONCILIATION.md) for current behavior. The `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED` activation gate keeps its legacy name and remains in force.


**Scope:** quotation checkout, YOUPI manual-UPI adapter, webhook, admin confirmation, and the planned finance/reconciliation features.  
**Method:** asset/actor/trust-boundary analysis plus a threat table with current controls and required mitigations.

---

## 1. Assets

| Asset | Why it matters |
|---|---|
| Customer money | Wrong settlement or double charge is a direct financial loss |
| Bank/UTR references | Identity of a real transfer; sensitive financial data |
| Customer PII (name, phone, email, address) | Privacy and regulatory exposure |
| Quotation/order integrity | Determines what is owed and what is delivered |
| Gateway merchant credentials | Full payment-initiating authority |
| Webhook signing secret | Ability to forge payment events |
| Admin sessions | Ability to move money and read PII |
| Audit trail / ledger | Dispute resolution and regulatory evidence |
| Receipts | Proof of payment issued to customers |

---

## 2. Actors

| Actor | Trust level |
|---|---|
| Anonymous internet user | Untrusted |
| Customer with a quote link | Authenticated by capability token only |
| Signed-in storefront user | Untrusted for payments |
| Admin (allowlisted) | Trusted for CRM, limited for money |
| Main admin / finance operator | Trusted for reconciliation and refunds |
| YOUPI gateway | Semi-trusted; messages must be authenticated |
| Bank statement CSV | Operator-provided, not independently authenticated |
| Insider with database access | High risk; controls are audit + least privilege |
| Deployment/CI | Must never expose secrets |

---

## 3. Trust boundaries

```
Browser (untrusted)
   │  HTTPS, capability token / admin session
   ▼
Next.js server (trusted)
   │  server-only env secrets
   ├──────────────▶ PostgreSQL (trusted, least privilege)
   │
   └──────────────▶ YOUPI API (semi-trusted)
                        │
                        └── signed webhook ──▶ Next.js webhook (verify raw body)

Finance operator ──▶ admin UI ──▶ reconciliation API ──▶ PostgreSQL
                                      ▲
Bank CSV (operator evidence, untrusted content)
```

Rules:

- The browser never receives merchant keys or webhook secrets.
- A redirect/callback from the gateway is **not** evidence.
- A webhook is authenticated but still **not** settlement.
- A CSV is evidence supplied by an operator; record who imported it.

---

## 4. Threat table

| ID | Threat | Current control | Gap / required mitigation | Priority |
|---|---|---|---|---|
| T01 | Forged webhook marks payment paid | Raw-body HMAC-SHA256, timing-safe compare, V2 timestamp binding | Ensure secret rotation procedure; reject if secret missing (already does) | Done |
| T02 | Replayed webhook applies twice | `payment_webhook_events.delivery_id` PK; early return | Fallback delivery ID `${paymentId}:${event}` can collide for distinct events; require the header or a payload UUID and reject otherwise | High |
| T03 | Duplicate checkout creates two open attempts | Partial unique index on `(order_id)` where pending/review | `startQuotePayment` uses separate statements without a transaction; race can throw or double-charge | High |
| T04 | Duplicate order for one enquiry | App-level `SELECT` then `INSERT` | No DB unique constraint; add `idx_orders_one_per_enquiry` and a transaction | High |
| T05 | Amount manipulation from browser | Server reads `enquiries.quote_amount`; ignores request body | New milestone endpoint must also ignore client amounts | Done for v1 |
| T06 | Webhook amount mismatch | Compares `amountPaise` to stored amount | Also compare `currency`, `orderId`, and `providerPaymentId` binding | Medium |
| T07 | Webhook for another order/substitutes payment | Matches `provider_payment_id` only | Verify `payload.orderId === orders.gateway_order_id`; reject otherwise | High |
| T08 | Confirm a failed/expired payment as paid | Blocks only `status = 'paid'` | Restrict `verified` to `review`/`reconciliation_pending`; require bank evidence note | High |
| T09 | Admin confirms own fraudulent payment | `MAIN_ADMIN_EMAIL` gate, audit log | Add second-person rule for high-value refunds; keep confirmation reason mandatory | Medium |
| T10 | Quote token guessing / enumeration | UUID v4 capability token; rate limit 60/min/IP | Ensure tokens are never logged in analytics; consider expiry after conversion | Low |
| T11 | IDOR on admin payment APIs | Admin session required | Add UUID validation; add finance-role checks before new endpoints | Medium |
| T12 | CSRF on admin money actions | JSON POST + session cookie | Add explicit Origin/Host check on state-changing admin routes; `SameSite=Lax` review | Medium |
| T13 | Privilege escalation via public sign-up | Admin allowlist; empty allowlist denies all | Keep allowlist server-side; never derive admin from user metadata | Done |
| T14 | Secret leakage in client bundle/logs | `server-only` imports; no NEXT_PUBLIC payment keys | Add log redaction for UTR/phone; ensure error responses never echo gateway bodies | Medium |
| T15 | CSV tampering / fake statement | None yet | Store checksum, importer identity, raw file; UI labels as operator evidence; reconciliation is manual and audited | High (new) |
| T16 | Duplicate bank transaction matched twice | None yet | Unique active match per payment and per transaction; fingerprint detection | High (new) |
| T17 | Refund exceeds captured amount | None yet | Transactional sum check with `FOR UPDATE`; dual approval above threshold | High (new) |
| T18 | Ledger tampering | None yet | Append-only trigger; no UPDATE/DELETE; reconciliation invariant report | High (new) |
| T19 | Rate-limit bypass via multiple instances | In-memory limiter | Use a shared store (Postgres/Redis) before finance launch; at minimum keep gateway-side limits | Medium |
| T20 | Webhook DoS via huge body | 64 KB cap on content-length and text | Keep cap; add reverse-proxy limit; reject non-JSON early | Done |
| T21 | Gateway timeout leaves customer stuck | `syncOpenPayment` polling | Keep polling; never infer success from a timeout | Done |
| T22 | Customer sees false success | Manual UPI maps to `review` only | Preserve this rule in every new provider adapter; test it | Done |
| T23 | UTR injection/XSS in admin UI | React escapes output | Render UTR in `<code>` only; never `dangerouslySetInnerHTML` | Low |
| T24 | Open redirect via `returnUrl` | Server builds `${origin}/quote/${token}` | Never accept a client-supplied return URL | Done |
| T25 | SSRF via `YOUPI_API_URL` | Operator-controlled env | Keep it server-only; validate HTTPS in production; no user input | Low |
| T26 | Insider directly updates `payments` | DB credentials | Least-privilege DB role; audit triggers for finance tables; backups | Medium |
| T27 | Receipt forgery | None yet | Receipts generated server-side with sequential number + verification code; PDF/print includes payment ID | Medium (new) |
| T28 | PII exposure in exports | Admin-only | Role-gate exports; redact phone/email unless finance role; log export actions | Medium |
| T29 | Replay after secret rotation | Delivery dedupe | Keep old secret for a bounded overlap window during rotation | Low |
| T30 | Clock skew breaks V2 signatures | V1 body signature accepted | Document that V1 is fallback; do not enforce a short timestamp window because YOUPI retries for up to 1 hour | Done |

---

## 5. Security requirements for the new finance features

1. **Roles:** `finance:view`, `finance:reconcile`, `finance:refund`, `finance:admin`. Enforce server-side on every route, not only in the UI.
2. **Two-person control:** refunds above a configurable threshold require a second approver. The approver cannot be the requester.
3. **Evidence, not assertion:** every `RECONCILED` state points to a `bank_transactions` row, an importer, and a timestamp.
4. **Idempotency:** every mutation accepts an idempotency key or derives one from `(payment_id, action, amount, source_ref)`.
5. **Audit:** log actor, IP, before/after state, amount, UTR, statement ID, and reason. Audit rows are append-only.
6. **Least privilege:** application DB role can `SELECT/INSERT` finance tables but not `UPDATE/DELETE financial_ledger`; the trigger enforces this regardless.
7. **Data minimization:** public quote endpoints return no phone/email; admin exports are role-gated.
8. **Retention:** define a retention period for raw webhook payloads and statement files; purge PII-bearing columns on request without deleting financial totals.
9. **Monitoring:** alert on webhook signature failures, amount mismatches, unmatched credits older than 24h, refunds above threshold, and repeated admin 403s.
10. **Backups:** daily encrypted backups; quarterly restore drill; ledger checksum report.

---

## 6. Regulatory and provider caveats

- YOUPI's README states that UPI alerts produce `OBSERVED_SUCCESS` with `settlementState: NOT_RECONCILED`; only an operator-imported statement produces `RECONCILED`. The system must preserve that distinction.
- A standard UPI receiving account does not automatically make a business model authorized. Confirm merchant onboarding, account terms, and applicable RBI/NPCI/UPI requirements with the bank and qualified advisers.
- Do not describe an observed alert, CSV, screenshot, or browser callback as "bank-verified".
- Do not enable automated fulfilment or real-money automation without independent security, bank, and regulatory approval.
- Keep the YOUPI integration isolated. If the provider changes, only the adapter should change.

---

## 7. Residual risks after planned mitigations

| Risk | Residual level | Reason |
|---|---|---|
| Operator imports a fraudulent CSV | Medium | Cannot be eliminated without a bank API; mitigated by audit, checksum, dual review |
| Insider with DB superuser access | Medium | Triggers and least privilege reduce but do not eliminate |
| Gateway outage during checkout | Low | Customer can retry; no false success |
| UPI reference typo by customer | Medium | Manual reconciliation catches most; UI validation and support process required |
| Multi-instance rate-limit gaps | Low–Medium | Shared limiter planned |
| Regulatory change | Medium | Legal review required before scale |

---

## 8. Pre-launch security checklist

- [ ] Webhook secret rotated and stored only in the deployment secret manager.
- [ ] `PAYMENTS_ENABLED` and new feature flags verified per environment.
- [ ] Admin allowlist and `MAIN_ADMIN_EMAIL` set correctly; empty allowlist tested.
- [ ] Every finance route returns 401/403 without the right role.
- [ ] Duplicate checkout, duplicate webhook, wrong amount, wrong currency, wrong order tests pass.
- [ ] Reconciliation and refund flows require an explicit actor and reason.
- [ ] Ledger append-only trigger verified.
- [ ] Logs contain no secrets, full UTRs, or full phone numbers.
- [ ] Backup/restore tested.
- [ ] Incident contact and rollback flags documented.
