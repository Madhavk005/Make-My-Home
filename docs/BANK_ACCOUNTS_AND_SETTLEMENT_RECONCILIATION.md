# Bank Accounts, YOUPI-PG Settlements and Reconciliation

This document describes the admin finance workflow added for business bank accounts,
gateway settlement reporting, actual bank credits and reconciliation.

> **Production activation is intentionally blocked.** Do **not** activate or change the
> production settlement account until the account details and YOUPI-PG merchant
> configuration have been independently verified. This repository does not seed any bank
> account and does not auto-activate any supplied account.

## Proposed SBI account (unverified)

The proposed business bank account details were supplied to the authorised operator
out of band and are **deliberately not recorded in this repository**. Retrieve them
from the secure handover record when an authorised operator is ready to begin
independent verification. They are **not** seeded, verified, activated, or assumed to
be registered with YOUPI-PG.

Record them in **Admin → Finance → Bank Accounts** only when an authorised operator is
ready to begin independent verification. Account numbers are encrypted at rest with
AES-256-GCM using `FINANCIAL_ENCRYPTION_KEY` and are only displayed masked
(`••••••<last4>`). Audit logs never store the full account number.

## How YOUPI-PG actually settles

YOUPI-PG is a **direct-to-bank** UPI flow with **0% gateway fees** in the current
integration:

- Customers pay UPI directly into the merchant receiving account configured in YOUPI-PG.
- The public gateway API has only payment creation, payment lookup and checkout cancel.
  There is **no payout/settlement API, no bank API and no scheduled bank pull**.
- Gateway receiving accounts are stored as a UPI VPA (ID), payee name and active flag.
  The gateway does **not** store or verify full bank account numbers or IFSC.
- `OBSERVED_SUCCESS` means an alert was attributed to a UPI session. It is **not** a bank
  settlement. `RECONCILED` is emitted only after an operator imports a downloaded bank
  statement CSV and one line matches receiving account, amount in paise and the
  12-digit reference.
- Therefore MMH keeps four separate records and never treats payment success as bank
  settlement:
  1. MMH customer payment (`payments`)
  2. Gateway settlement batch (`gateway_settlements`) + line items mapping payments
  3. Actual bank credit (`bank_credits`)
  4. Reconciliation run/records/exceptions

## Exact manual verification and setup steps

1. **Independently verify the bank details.** Confirm account holder name, account
   number, IFSC and the branch with SBI through a bank-issued statement, branch
   confirmation, penny-drop or callback. Record the evidence reference in MMH under
   **Bank Accounts → Verify**. The account creator cannot verify the same account; a
   second authorised admin must record the verification.
2. **Confirm the merchant UPI VPA linked to the verified SBI account.** YOUPI-PG
   configures a receiving **UPI VPA**, not full bank credentials. Confirm from the bank
   which UPI ID is linked to the verified account. Do not guess a VPA.
3. **Configure the receiving account in YOUPI-PG merchant admin manually.** Using the
   gateway operator/admin functions (authenticated with the gateway's
   `ADMIN_API_TOKEN`/admin session):
   - List current receiving accounts: `GET /api/v1/admin/upi-accounts`
   - Add the verified receiving VPA: `POST /api/v1/admin/upi-accounts` with
     `{ "upiId": "<verified-vpa>", "payeeName": "<verified account holder / payee>",
     "isActive": false }`
   - Confirm the returned receiving account `id`.
   - Activate it only after review: `POST /api/v1/admin/upi-accounts/<id>/activate`
     (this atomically deactivates other VPAs).
   - Capture the receiving account `id` as the gateway reference.
   Never send bank account numbers or IFSC to the customer checkout/payment-creation API.
4. **Record the gateway reference in MMH.** In **Bank Accounts**, after independent
   verification, activate settlement for the verified account and record the YOUPI-PG
   receiving account reference/UPI ID and confirmation note.
5. **Production activation gate.** Production activation remains locked unless
   `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=true` is set after the review above.
   Leaving it false/unset keeps the admin API and UI from activating settlement in
   production. Local development is allowed to record a verified account without
   flipping the production gate.
6. **Import the bank statement in YOUPI-PG** (operator action, not a bank API):
   `POST /api/v1/admin/statements/import` with
   `{ "receivingAccountId": "<gateway account id>", "csv": "<downloaded statement CSV>" }`.
   Accepted CSV exports include a date, narration and deposit/credit column (for example
   HDFC `Date, Narration, Chq./Ref.No., Value Dt, Withdrawal Amt., Deposit Amt.,
   Closing Balance`). UPI credits must carry the 12-digit reference in the narration or
   reference column.
7. **Record gateway settlement batches in MMH** (**Finance → Settlements → Record
   settlement report**) using references/amounts from the official YOUPI-PG
   settlement/statement report, and map line items to MMH payments. Do not invent
   settlement references. Fee/tax defaults to 0 for YOUPI-PG's current 0% pricing, but
   record any amount shown in the report rather than assuming.
8. **Record actual bank credits separately** (**Bank credits → Record bank credit**) from
   the SBI statement/credit entry, then link each completed settlement to its actual
   bank credit. Record only credits that actually appear in the bank account.
9. **Run reconciliation** (**Reconciliation & exceptions → Run reconciliation**). It
   compares payments, settlement line items/batches and bank credits and opens
   exceptions for unsettled payments, missing settlements, amount/fee discrepancies,
   duplicate settlement references, failed settlements, unmatched bank credits and wrong
   destination accounts. Resolve exceptions with a documented action and notes; every
   transition is appended to the audit trail.
10. **Exports** for settlements, settlement line items, bank credits, reconciliation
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

## Security notes

- `FINANCIAL_ENCRYPTION_KEY` is server-only, required in production by
  `npm run env:check`, and used for AES-256-GCM at-rest encryption plus keyed duplicate
  fingerprints. Rotating the key requires re-encrypting stored account numbers.
- Account numbers are masked in list/detail APIs, exports and audit details. Full
  account numbers are never logged, never returned to the browser and never sent to
  gateway checkout APIs.
- Bank verification history, bank account audit logs and exception events are
  append-only (`UPDATE`/`DELETE` blocked by database triggers).
- Changing account number/IFSC resets verification and deactivates settlement status;
  primary account changes require explicit confirmation plus last-4 verification.
- Direct bank transfer (if added later) must remain a distinct flow and must never be
  auto-marked paid from an uploaded screenshot.
