import test from "node:test";
import assert from "node:assert/strict";
import {
  accountFingerprint,
  decryptSensitive,
  encryptSensitive,
  isValidAccountNumber,
  isValidIfsc,
  maskAccountNumber,
  normalizeAccountNumber,
  resolvePaymentPeriod,
  validateBankAccountInput,
  validateBankCreditInput,
  validateFinancialConfig,
  validateSettlementInput,
} from "../src/lib/finance-security";
import { resolveEffectivePermissions, ROLE_PERMISSION_DEFAULTS } from "../src/lib/rbac-core";

const KEY = "test-financial-encryption-key-that-is-long-enough-123";

test("account numbers are normalized, validated and masked", () => {
  assert.equal(normalizeAccountNumber(" 9123 4567-8901 "), "912345678901");
  assert.equal(isValidAccountNumber("912345678901"), true);
  assert.equal(isValidAccountNumber("1234"), false);
  assert.equal(isValidIfsc("TEST0000001"), true);
  assert.equal(isValidIfsc("SBIN031142"), false);
  assert.equal(maskAccountNumber("912345678901"), "••••••8901");
  assert.equal(maskAccountNumber("912345678901").includes("912345"), false);
  assert.equal(maskAccountNumber(""), "••••••");
});

test("sensitive bank data is encrypted at rest with AES-GCM and round-trips", () => {
  const encrypted = encryptSensitive("912345678901", KEY);
  assert.notEqual(encrypted, "912345678901");
  assert.equal(encrypted.includes("912345678901"), false);
  assert.match(encrypted, /^v1:/);
  assert.equal(decryptSensitive(encrypted, KEY), "912345678901");
  const second = encryptSensitive("912345678901", KEY);
  assert.notEqual(encrypted, second, "random IV must produce different ciphertext");
  assert.notEqual(
    accountFingerprint({ ifsc: "TEST0000001", accountNumber: "912345678901" }, KEY),
    accountFingerprint({ ifsc: "TEST0000001", accountNumber: "912345678902" }, KEY),
  );
  assert.throws(() => decryptSensitive(encrypted, "a-different-key-value-that-is-long-enough-456"));
});

test("bank account input validation rejects malformed details", () => {
  const valid = validateBankAccountInput({
    label: "Primary collections",
    bankName: "State Bank of India",
    accountHolderName: "Test Account Holder",
    accountNumber: "912345678901",
    ifscCode: "TEST0000001",
    upiVpa: "merchant@okaxis",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.ifscCode, "TEST0000001");
    assert.equal(valid.value.accountNumber, "912345678901");
  }
  const invalid = validateBankAccountInput({
    label: "A",
    bankName: "",
    accountHolderName: "",
    accountNumber: "abc",
    ifscCode: "BAD",
    upiVpa: "not-a-vpa",
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.ok(invalid.errors.length >= 4);
});

test("settlement validation enforces net = gross - fee - tax and line totals", () => {
  const valid = validateSettlementInput({
    settlementReference: "YPS-2026-001",
    status: "completed",
    grossAmountPaise: 100000,
    feePaise: 0,
    taxPaise: 0,
    netAmountPaise: 100000,
    lineItems: [{ paymentId: "p1", amountPaise: 100000 }],
  });
  assert.equal(valid.ok, true);
  const invalid = validateSettlementInput({
    settlementReference: "YPS-2026-002",
    status: "completed",
    grossAmountPaise: 100000,
    feePaise: 500,
    taxPaise: 90,
    netAmountPaise: 100000,
    lineItems: [{ amountPaise: 100000, feePaise: 10, taxPaise: 0, netPaise: 99980 }],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.errors.some((message) => message.includes("Net amount must equal")));
    assert.ok(invalid.errors.some((message) => message.includes("Line 1 net must equal")));
  }
});

test("bank credit and period validation", () => {
  const credit = validateBankCreditInput({
    bankAccountId: "00000000-0000-0000-0000-000000000000",
    creditReference: "SBIN-CR-001",
    amountPaise: 50000,
    creditedAt: "2026-12-18T00:00:00.000Z",
  });
  assert.equal(credit.ok, true);
  assert.equal(validateBankCreditInput({ amountPaise: 0, creditedAt: "bad" }).ok, false);

  assert.deepEqual(resolvePaymentPeriod({ preset: "today", todayIso: "2026-12-18" }), {
    ok: true,
    preset: "today",
    from: "2026-12-18",
    to: "2026-12-18",
  });
  assert.deepEqual(resolvePaymentPeriod({ preset: "week", todayIso: "2026-12-18" }), {
    ok: true,
    preset: "week",
    from: "2026-12-12",
    to: "2026-12-18",
  });
  assert.deepEqual(resolvePaymentPeriod({ preset: "month", todayIso: "2026-12-18" }), {
    ok: true,
    preset: "month",
    from: "2026-12-01",
    to: "2026-12-18",
  });
  const custom = resolvePaymentPeriod({
    preset: "custom",
    from: "2026-11-01",
    to: "2026-11-30",
  });
  assert.equal(custom.ok, true);
  if (custom.ok) assert.equal(custom.from, "2026-11-01");
  assert.equal(
    resolvePaymentPeriod({ preset: "custom", from: "2026-12-01", to: "2026-11-01" }).ok,
    false,
  );
});

test("production financial configuration requires encryption and blocks settlement activation by default", () => {
  const locked = validateFinancialConfig({
    nodeEnv: "production",
    encryptionKey: KEY,
    activationApproved: undefined,
  });
  assert.equal(locked.ok, true);
  assert.equal(locked.activationAllowed, false);

  const lockedApproved = validateFinancialConfig({
    nodeEnv: "production",
    encryptionKey: KEY,
    activationApproved: "true",
  });
  assert.equal(lockedApproved.activationAllowed, true);

  const missingKey = validateFinancialConfig({
    nodeEnv: "production",
    encryptionKey: "",
  });
  assert.equal(missingKey.ok, false);
  assert.ok(missingKey.errors.some((error) => error.includes("FINANCIAL_ENCRYPTION_KEY")));

  const local = validateFinancialConfig({
    nodeEnv: "development",
    encryptionKey: "",
  });
  assert.equal(local.activationAllowed, true);
});

test("new finance permissions are isolated to Super Admin and explicitly authorised Finance Admin", () => {
  const sensitive = [
    "bank_accounts:view",
    "bank_accounts:add",
    "bank_accounts:edit",
    "bank_accounts:verify",
    "bank_accounts:activate",
    "bank_accounts:change_primary",
    "settlements:view",
    "settlements:manage",
    "finance:export",
    "reconciliation:resolve",
  ] as const;

  const viewer = resolveEffectivePermissions({
    dbRoles: ["viewer"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  for (const permission of sensitive) {
    assert.equal(viewer.permissions.has(permission), false, `viewer must not have ${permission}`);
  }

  const adminOnly = resolveEffectivePermissions({
    dbRoles: [],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: true,
  });
  for (const permission of sensitive) {
    assert.equal(adminOnly.permissions.has(permission), false, `env admin must not get ${permission}`);
  }

  const finance = resolveEffectivePermissions({
    dbRoles: ["finance_manager"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  for (const permission of sensitive) {
    assert.equal(finance.permissions.has(permission), true, `finance_manager should get ${permission}`);
  }

  const superAdmin = resolveEffectivePermissions({
    dbRoles: ["super_admin"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  for (const permission of sensitive) {
    assert.equal(superAdmin.permissions.has(permission), true);
  }

  assert.ok(ROLE_PERMISSION_DEFAULTS.finance_manager.includes("reconciliation:resolve"));

});

test("settlement and bank credit dates are validated before reaching Postgres", () => {
  const base = {
    settlementReference: "YPS-DATE-001",
    status: "completed" as const,
    grossAmountPaise: 1000,
    feePaise: 0,
    taxPaise: 0,
    netAmountPaise: 1000,
    lineItems: [{ amountPaise: 1000 }],
  };
  assert.equal(
    validateSettlementInput({ ...base, expectedCreditDate: "2026-02-29" }).ok,
    false,
  );
  assert.equal(
    validateSettlementInput({ ...base, expectedCreditDate: "2026-12-18" }).ok,
    true,
  );
  assert.equal(
    validateSettlementInput({ ...base, settledAt: "not-a-date" }).ok,
    false,
  );
  assert.equal(
    validateBankCreditInput({
      bankAccountId: "00000000-0000-0000-0000-000000000000",
      creditReference: "CR-DATE-1",
      amountPaise: 1000,
      creditedAt: "2026-12-18T10:00:00.000Z",
      valueDate: "18-12-2026",
    }).ok,
    false,
  );
});
