# Bank Accounts, Settlements and Reconciliation

This document describes the admin finance workflow for business bank accounts,
settlement reporting, actual bank credits and reconciliation. The obsolete YOUPI-PG
gateway integration has been removed; direct SBI UPI is the customer payment path.

> **Production activation is intentionally blocked.** Do **not** activate or change the
> production settlement account until the account details and receiving configuration
> have been independently verified. This repository does not seed any bank account and
> does not auto-activate any supplied account.

## Proposed SBI account (unverified)

The proposed business bank account details were supplied to the authorised operator
out of band and are **deliberately not recorded in this repository**. Retrieve them
from the secure handover record when an authorised operator is ready to begin
independent verification. They are **not** seeded, verified, activated, or assumed to
be configured anywhere.

Record them in **Admin → Finance → Bank Accounts** only when an authorised operator is
ready to begin independent verification. Account numbers are encrypted at rest with
AES-256-GCM using `FINANCIAL_ENCRYPTION_KEY` and are only displayed masked
(`••••••<last4>`). Audit logs never store the full account number.

## Why settlement records stay separate

Direct SBI UPI payments credit the verified SBI bank account directly; there is **no
third-party gateway payout/settlement API, no bank API and no automatic bank pull**.
MMH therefore keeps four separate records and never treats payment success as bank
settlement:

1. MMH customer payment (`payments`)
2. Settlement batch (`gateway_settlements`, retained as a generic finance model) and
   line items mapping payments
3. Actual bank credit (`bank_credits`)
4. Reconciliation run/records/exceptions

The legacy provider/value names in the settlement tables are retained for schema and
historical-record compatibility; they do not activate any gateway integration.

## Manual verification and setup steps

1. **Independently verify the bank details.** Confirm account holder name, account
   number, IFSC and the branch with SBI through a bank-issued statement, branch
   confirmation, penny-drop or callback. Record the evidence reference in MMH under
   **Bank Accounts → Verify**. The account creator cannot verify the same account; a
   second authorised admin must record the verification.
2. **Confirm the merchant UPI VPA linked to the verified SBI account.** Confirm from
   the bank which UPI ID is linked to the verified account. Do not guess a VPA. The
   approved public VPA and payee name are configured in `NEXT_PUBLIC_UPI_VPA` and
   `NEXT_PUBLIC_UPI_PAYEE_NAME`; never put bank credentials or private secrets there.
3. **Record the receiving reference in MMH.** In **Bank Accounts**, after independent
   verification, activate settlement for the verified account and record the receiving
   account reference/UPI ID and confirmation note.
4. **Production activation gate.** Production activation remains locked unless
   `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=true` is set after the review above.
   The environment variable keeps its legacy name; it is maintained as the activation
   safety gate. Leaving it false/unset keeps the admin API and UI from activating
   settlement in production. Local development is allowed to record a verified account
   without flipping the production gate.
5. **Record settlement batches in MMH** (**Finance → Settlements → Record settlement
   report**) only when a real provider/bank settlement report exists, using its actual
   references and amounts, and map line items to MMH payments. Do not invent settlement
   references or fees.
6. **Record actual bank credits separately** (**Bank credits → Record bank credit**) from
   the SBI statement/credit entry, then link each completed settlement to its actual
   bank credit. Record only credits that actually appear in the bank account.
7. **Run reconciliation** (**Reconciliation & exceptions → Run reconciliation**). It
   compares payments, settlement line items/batches and bank credits and opens
   exceptions for unsettled payments, missing settlements, amount/fee discrepancies,
   duplicate settlement references, failed settlements, unmatched bank credits and wrong
   destination accounts. Resolve exceptions with a documented action and notes; every
   transition is appended to the audit trail.
8. **Exports** for settlements, settlement line items, bank credits, reconciliation
   records and exceptions require the `finance:export` permission and contain masked
   account numbers only.

## Permissions

New granular permissions (seeded by migration `017_bank_accounts_settlements.sql`):

- `bank_accounts:view`, `bank_accounts:add`, `bank_accounts:edit`,
  `bank_accounts:verify`, `bank_accounts:activate`,
  `bank_accounts:change_primary`
- `settlements:view`, `settlements:manage`
- `finance:export`
- `reconciliation:resolve`

They are granted to `super_admin` and the explicitly authorised `finance_manager`
("Finance Admin") role. Other admin roles do not receive them by default; grant
individually only when required.

## Direct SBI UPI verification credit ledger

Direct SBI UPI Intent payments (provider `direct_upi`) are verified separately from
settlement batches/reconciliation. An authorised operator with `payments:verify`
records the actual SBI bank credit evidence in **Admin → Payments → Direct SBI UPI
verification queue**; the immutable evidence row is stored in
`direct_upi_bank_credits` (migration `019_direct_sbi_upi.sql`) with exact amount, INR,
matched UTR and unique SBI transaction reference checks. Do not fabricate settlement
batches for direct-UPI payments. Keep
`YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false` until the activation blockers in
this document are cleared. See `docs/DIRECT_SBI_UPI_IMPLEMENTATION.md`.

## Security notes

- `FINANCIAL_ENCRYPTION_KEY` is server-only, required in production by
  `npm run env:check`, and used for AES-256-GCM at-rest encryption plus keyed duplicate
  fingerprints. Rotating the key requires re-encrypting stored account numbers.
- Account numbers are masked in list/detail APIs, exports and audit details. Full
  account numbers are never logged, never returned to the browser and never sent to
  customer checkout APIs.
- Bank verification history, bank account audit logs and exception events are
  append-only (`UPDATE`/`DELETE` blocked by database triggers).
- Changing account number/IFSC resets verification and deactivates settlement status;
  primary account changes require explicit confirmation plus last-4 verification.
- Direct bank transfer (if added later) must remain a distinct flow and must never be
  auto-marked paid from an uploaded screenshot.
