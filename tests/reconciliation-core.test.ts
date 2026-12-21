import test from "node:test";
import assert from "node:assert/strict";
import { buildReconciliationFindings } from "../src/lib/reconciliation-core";

const baseInput = {
  activeSettlementAccountId: "acct-1",
  payments: [] as Parameters<typeof buildReconciliationFindings>[0]["payments"],
  lineItems: [] as Parameters<typeof buildReconciliationFindings>[0]["lineItems"],
  settlements: [] as Parameters<typeof buildReconciliationFindings>[0]["settlements"],
  bankCredits: [] as Parameters<typeof buildReconciliationFindings>[0]["bankCredits"],
};

function settlement(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    settlementReference: "SET-1",
    provider: "youpi",
    status: "completed",
    grossAmountPaise: 100000,
    feePaise: 0,
    taxPaise: 0,
    netAmountPaise: 100000,
    destinationBankAccountId: "acct-1",
    bankCreditId: "c1",
    settledAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function credit(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    bankAccountId: "acct-1",
    creditReference: "CR-1",
    amountPaise: 100000,
    creditedAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function line(overrides: Record<string, unknown> = {}) {
  return {
    id: "l1",
    settlementId: "s1",
    settlementReference: "SET-1",
    settlementStatus: "completed",
    settlementGrossPaise: 100000,
    settlementFeePaise: 0,
    settlementTaxPaise: 0,
    settlementNetPaise: 100000,
    settlementBankCreditId: "c1",
    settlementBankAccountId: "acct-1",
    paymentId: "p1",
    gatewayPaymentId: "gw_1",
    amountPaise: 100000,
    feePaise: 0,
    taxPaise: 0,
    netPaise: 100000,
    ...overrides,
  };
}

function payment(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    providerPaymentId: "gw_1",
    amountPaise: 100000,
    status: "paid",
    utr: "401537805904",
    ...overrides,
  };
}

test("fully matched payment, settlement and bank credit produces no findings", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
    settlements: [settlement()],
    lineItems: [line()],
    bankCredits: [credit()],
  });
  assert.equal(findings.length, 0);
});

test("payment success without a settlement line is flagged as unsettled, not settled", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].exceptionType, "unsettled_payment");
  assert.equal(findings[0].paymentId, "p1");
});

test("completed settlement without a bank credit is flagged as missing settlement", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
    settlements: [settlement({ bankCreditId: null })],
    lineItems: [line()],
  });
  assert.ok(findings.some((item) => item.exceptionType === "missing_settlement"));
});

test("duplicate settlement references are detected", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
    settlements: [
      settlement({ id: "s1", bankCreditId: null }),
      settlement({ id: "s2", settlementReference: "set-1", bankCreditId: null }),
    ],
    lineItems: [line({ settlementId: "s1" })],
  });
  assert.ok(findings.some((item) => item.exceptionType === "duplicate_settlement_reference"));
});

test("incorrect amounts and fee mismatches are detected", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment({ amountPaise: 100000 })],
    settlements: [settlement()],
    lineItems: [line({ amountPaise: 95000, netPaise: 95000 })],
    bankCredits: [credit({ amountPaise: 90000 })],
  });
  const types = findings.map((item) => item.exceptionType);
  assert.ok(types.includes("amount_discrepancy"));
  assert.ok(findings.some((item) => item.exceptionType === "amount_discrepancy" && item.differencePaise !== 0));

  const feeFindings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
    settlements: [
      settlement({
        grossAmountPaise: 100000,
        feePaise: 100,
        taxPaise: 18,
        netAmountPaise: 100000,
      }),
    ],
    lineItems: [line({ feePaise: 100, taxPaise: 18, netPaise: 99882 })],
    bankCredits: [credit()],
  });
  assert.ok(feeFindings.some((item) => item.exceptionType === "fee_discrepancy"));
});

test("failed settlements, unmatched bank credits and wrong destination are detected", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [],
    settlements: [
      settlement({
        id: "s1",
        status: "failed",
        grossAmountPaise: 50000,
        netAmountPaise: 50000,
        destinationBankAccountId: "acct-2",
        bankCreditId: null,
      }),
    ],
    lineItems: [],
    bankCredits: [credit({ id: "c2", bankAccountId: "acct-2", creditReference: "CR-2", amountPaise: 50000 })],
  });
  const types = findings.map((item) => item.exceptionType);
  assert.ok(types.includes("failed_settlement"));
  assert.ok(types.includes("unmatched_bank_credit"));

  const wrongCredit = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
    settlements: [settlement({ destinationBankAccountId: "acct-2" })],
    lineItems: [line({ settlementBankAccountId: "acct-2" })],
    bankCredits: [credit({ bankAccountId: "acct-1" })],
  });
  assert.ok(wrongCredit.some((item) => item.exceptionType === "wrong_destination"));
});

test("reversed settlements are flagged and deduplicated", () => {
  const findings = buildReconciliationFindings({
    ...baseInput,
    payments: [payment()],
    settlements: [
      settlement({
        status: "reversed",
        bankCreditId: null,
      }),
    ],
    lineItems: [line({ settlementStatus: "reversed" })],
  });
  const reversed = findings.filter((item) => item.title === "Settlement reversed");
  assert.equal(reversed.length, 1);
  assert.equal(reversed[0].exceptionType, "failed_settlement");
  assert.equal(reversed[0].severity, "critical");
  assert.equal(reversed[0].details.settlementStatus, "reversed");

  const emptyReversed = buildReconciliationFindings({
    ...baseInput,
    settlements: [settlement({ status: "reversed", bankCreditId: null })],
    lineItems: [],
  });
  assert.ok(emptyReversed.some((item) => item.title === "Settlement reversed"));
});
