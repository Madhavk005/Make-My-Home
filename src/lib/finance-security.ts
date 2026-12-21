/**
 * Pure security and validation helpers for bank accounts, settlements and
 * reconciliation. No `server-only` marker and no database access so these
 * rules can be unit tested directly.
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

export const BANK_VERIFICATION_STATUSES = ["unverified", "verified", "rejected"] as const;
export type BankVerificationStatus = (typeof BANK_VERIFICATION_STATUSES)[number];

export const SETTLEMENT_STATUSES = [
  "pending",
  "processing",
  "completed",
  "failed",
  "reversed",
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const EXCEPTION_TYPES = [
  "unsettled_payment",
  "missing_settlement",
  "amount_discrepancy",
  "fee_discrepancy",
  "duplicate_settlement_reference",
  "failed_settlement",
  "unmatched_bank_credit",
  "wrong_destination",
] as const;
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];

export const EXCEPTION_STATUSES = ["open", "under_review", "resolved"] as const;
export type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];

export const PAYMENT_PERIOD_PRESETS = ["today", "week", "month", "custom"] as const;
export type PaymentPeriodPreset = (typeof PAYMENT_PERIOD_PRESETS)[number];

const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/;

export function normalizeAccountNumber(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/[\s-]/g, "").trim();
}

export function isValidAccountNumber(value: unknown): boolean {
  const normalized = normalizeAccountNumber(value);
  return /^\d{9,18}$/.test(normalized);
}

export function accountNumberLast4(value: unknown): string {
  const normalized = normalizeAccountNumber(value);
  return normalized.slice(-4).padStart(4, "0");
}

/** Masks an account number so only the final four digits can be displayed. */
export function maskAccountNumber(value: unknown): string {
  const normalized = normalizeAccountNumber(value);
  if (!normalized) return "••••••";
  const last4 = normalized.slice(-4);
  return `••••••${last4}`;
}

export function normalizeIfsc(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, "").toUpperCase();
}

export function isValidIfsc(value: unknown): boolean {
  return IFSC_PATTERN.test(normalizeIfsc(value));
}

export function isValidUpiVpa(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  return typeof value === "string" && UPI_PATTERN.test(value.trim());
}

function decodeEncryptionKey(key: string | Buffer): Buffer {
  if (Buffer.isBuffer(key)) {
    if (key.length === 32) return key;
    return createHash("sha256").update(key).digest();
  }
  const trimmed = key.trim();
  if (!trimmed) throw new Error("Encryption key is required.");
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.length === 32) return decoded;
  return createHash("sha256").update(trimmed).digest();
}

/**
 * AES-256-GCM encryption for at-rest sensitive fields. Output format:
 * `v1:<iv base64>:<auth tag base64>:<ciphertext base64>`.
 */
export function encryptSensitive(plaintext: string, key: string | Buffer): string {
  const keyBuffer = decodeEncryptionKey(key);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBuffer, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function decryptSensitive(payload: string, key: string | Buffer): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unsupported encrypted payload format.");
  }
  const keyBuffer = decodeEncryptionKey(key);
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");
  const decipher = createDecipheriv("aes-256-gcm", keyBuffer, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/** Deterministic, keyed fingerprint used to block duplicate account numbers. */
export function accountFingerprint(input: { ifsc: string; accountNumber: string }, key: string | Buffer): string {
  const keyBuffer = decodeEncryptionKey(key);
  const normalized = `${normalizeIfsc(input.ifsc)}:${normalizeAccountNumber(input.accountNumber)}`;
  return createHmac("sha256", keyBuffer).update(normalized).digest("hex");
}

export type BankAccountInput = {
  label: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  branchName?: string | null;
  accountType?: "savings" | "current" | "other";
  upiVpa?: string | null;
  notes?: string | null;
};

export function validateBankAccountInput(
  input: Partial<BankAccountInput>,
): { ok: true; value: BankAccountInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

  const label = text(input.label);
  const bankName = text(input.bankName);
  const accountHolderName = text(input.accountHolderName);
  const accountNumber = normalizeAccountNumber(input.accountNumber);
  const ifscCode = normalizeIfsc(input.ifscCode);
  const branchName = text(input.branchName) || null;
  const accountType = (text(input.accountType) || "savings") as BankAccountInput["accountType"];
  const upiVpa = text(input.upiVpa) || null;
  const notes = text(input.notes) || null;

  if (label.length < 2 || label.length > 120) errors.push("Account label must be 2–120 characters.");
  if (bankName.length < 2 || bankName.length > 160) errors.push("Bank name must be 2–160 characters.");
  if (accountHolderName.length < 2 || accountHolderName.length > 160) {
    errors.push("Account holder name must be 2–160 characters.");
  }
  if (!isValidAccountNumber(accountNumber)) {
    errors.push("Account number must contain 9–18 digits.");
  }
  if (!isValidIfsc(ifscCode)) {
    errors.push("IFSC must match the 11-character Indian IFSC format (e.g. SBIN0000001).");
  }
  if (!accountType || !["savings", "current", "other"].includes(accountType)) {
    errors.push("Account type must be savings, current or other.");
  }
  if (!isValidUpiVpa(upiVpa)) {
    errors.push("UPI ID must be in the format name@bank.");
  }
  if (branchName && branchName.length > 160) errors.push("Branch name is too long.");
  if (notes && notes.length > 1000) errors.push("Notes must be at most 1000 characters.");

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      label,
      bankName,
      accountHolderName,
      accountNumber,
      ifscCode,
      branchName,
      accountType,
      upiVpa,
      notes,
    },
  };
}

export type SettlementLineInput = {
  paymentId?: string | null;
  gatewayPaymentId?: string | null;
  orderReference?: string | null;
  utr?: string | null;
  amountPaise: number;
  feePaise?: number;
  taxPaise?: number;
  netPaise?: number;
};

export type SettlementInput = {
  settlementReference: string;
  status: SettlementStatus;
  grossAmountPaise: number;
  feePaise: number;
  taxPaise: number;
  netAmountPaise: number;
  destinationBankAccountId?: string | null;
  expectedCreditDate?: string | null;
  settledAt?: string | null;
  reportSource?: string | null;
  reportReference?: string | null;
  notes?: string | null;
  lineItems: SettlementLineInput[];
};

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isValidTimestamp(value: string): boolean {
  return !Number.isNaN(new Date(value).getTime());
}

export function validateSettlementInput(
  input: Partial<SettlementInput>,
): { ok: true; value: SettlementInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const reference = typeof input.settlementReference === "string" ? input.settlementReference.trim() : "";
  if (reference.length < 3 || reference.length > 120) {
    errors.push("Settlement reference must be 3–120 characters.");
  }
  const status = input.status;
  if (!status || !(SETTLEMENT_STATUSES as readonly string[]).includes(status)) {
    errors.push("Settlement status is invalid.");
  }
  const gross = input.grossAmountPaise;
  const fee = input.feePaise ?? 0;
  const tax = input.taxPaise ?? 0;
  const net = input.netAmountPaise;
  if (!isNonNegativeInteger(gross)) errors.push("Gross amount must be a non-negative integer in paise.");
  if (!isNonNegativeInteger(fee)) errors.push("Fee must be a non-negative integer in paise.");
  if (!isNonNegativeInteger(tax)) errors.push("Tax must be a non-negative integer in paise.");
  if (!isNonNegativeInteger(net)) errors.push("Net amount must be a non-negative integer in paise.");
  if (
    isNonNegativeInteger(gross) &&
    isNonNegativeInteger(fee) &&
    isNonNegativeInteger(tax) &&
    isNonNegativeInteger(net) &&
    net !== gross - fee - tax
  ) {
    errors.push("Net amount must equal gross minus fee minus tax.");
  }

  const expectedCreditDate =
    typeof input.expectedCreditDate === "string" && input.expectedCreditDate.trim()
      ? input.expectedCreditDate.trim()
      : null;
  if (expectedCreditDate && !isValidDateOnly(expectedCreditDate)) {
    errors.push("Expected credit date must be a valid YYYY-MM-DD date.");
  }
  const settledAt =
    typeof input.settledAt === "string" && input.settledAt.trim()
      ? input.settledAt.trim()
      : null;
  if (settledAt && !isValidTimestamp(settledAt)) {
    errors.push("Settled at must be a valid date/time.");
  }

  const lineItems = Array.isArray(input.lineItems) ? input.lineItems : [];
  for (const [index, line] of lineItems.entries()) {
    if (!line || typeof line !== "object") {
      errors.push(`Line ${index + 1} is invalid.`);
      continue;
    }
    if (!isNonNegativeInteger(line.amountPaise) || line.amountPaise <= 0) {
      errors.push(`Line ${index + 1} amount must be a positive integer in paise.`);
    }
    const lineFee = line.feePaise ?? 0;
    const lineTax = line.taxPaise ?? 0;
    if (!isNonNegativeInteger(lineFee) || !isNonNegativeInteger(lineTax)) {
      errors.push(`Line ${index + 1} fee/tax must be non-negative integers.`);
    }
    if (line.netPaise !== undefined) {
      if (!isNonNegativeInteger(line.netPaise)) {
        errors.push(`Line ${index + 1} net must be a non-negative integer.`);
      } else if (
        isNonNegativeInteger(line.amountPaise) &&
        isNonNegativeInteger(lineFee) &&
        isNonNegativeInteger(lineTax) &&
        line.netPaise !== line.amountPaise - lineFee - lineTax
      ) {
        errors.push(`Line ${index + 1} net must equal amount minus fee minus tax.`);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      settlementReference: reference,
      status: status as SettlementStatus,
      grossAmountPaise: gross as number,
      feePaise: fee as number,
      taxPaise: tax as number,
      netAmountPaise: net as number,
      destinationBankAccountId:
        typeof input.destinationBankAccountId === "string" ? input.destinationBankAccountId : null,
      expectedCreditDate,
      settledAt,
      reportSource:
        typeof input.reportSource === "string" && input.reportSource.trim()
          ? input.reportSource.trim()
          : null,
      reportReference:
        typeof input.reportReference === "string" && input.reportReference.trim()
          ? input.reportReference.trim()
          : null,
      notes:
        typeof input.notes === "string" && input.notes.trim() ? input.notes.trim() : null,
      lineItems: lineItems.map((line) => {
        const lineFee = line.feePaise ?? 0;
        const lineTax = line.taxPaise ?? 0;
        return {
          paymentId: line.paymentId ?? null,
          gatewayPaymentId: line.gatewayPaymentId?.trim() || null,
          orderReference: line.orderReference?.trim() || null,
          utr: line.utr?.trim() || null,
          amountPaise: line.amountPaise,
          feePaise: lineFee,
          taxPaise: lineTax,
          netPaise: line.netPaise ?? line.amountPaise - lineFee - lineTax,
        };
      }),
    },
  };
}

export type BankCreditInput = {
  bankAccountId: string;
  creditReference: string;
  bankTransactionId?: string | null;
  amountPaise: number;
  creditedAt: string;
  valueDate?: string | null;
  narration?: string | null;
  source?: "manual_entry" | "statement_import";
  statementReference?: string | null;
};

export function validateBankCreditInput(
  input: Partial<BankCreditInput>,
): { ok: true; value: BankCreditInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const reference = typeof input.creditReference === "string" ? input.creditReference.trim() : "";
  if (reference.length < 2 || reference.length > 160) {
    errors.push("Bank credit reference must be 2–160 characters.");
  }
  if (!isNonNegativeInteger(input.amountPaise) || input.amountPaise <= 0) {
    errors.push("Bank credit amount must be a positive integer in paise.");
  }
  const creditedAt = typeof input.creditedAt === "string" ? input.creditedAt.trim() : "";
  if (!creditedAt || Number.isNaN(new Date(creditedAt).getTime())) {
    errors.push("Credited date is invalid.");
  }
  const valueDate =
    typeof input.valueDate === "string" && input.valueDate.trim() ? input.valueDate.trim() : null;
  if (valueDate && !isValidDateOnly(valueDate)) {
    errors.push("Value date must be a valid YYYY-MM-DD date.");
  }
  if (typeof input.bankAccountId !== "string" || !input.bankAccountId.trim()) {
    errors.push("Destination bank account is required.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      bankAccountId: input.bankAccountId as string,
      creditReference: reference,
      bankTransactionId:
        typeof input.bankTransactionId === "string" && input.bankTransactionId.trim()
          ? input.bankTransactionId.trim()
          : null,
      amountPaise: input.amountPaise as number,
      creditedAt,
      valueDate,
      narration:
        typeof input.narration === "string" && input.narration.trim()
          ? input.narration.trim()
          : null,
      source: input.source === "statement_import" ? "statement_import" : "manual_entry",
      statementReference:
        typeof input.statementReference === "string" && input.statementReference.trim()
          ? input.statementReference.trim()
          : null,
    },
  };
}

export function resolvePaymentPeriod(input: {
  preset?: string | null;
  from?: string | null;
  to?: string | null;
  todayIso?: string;
}): { ok: true; preset: PaymentPeriodPreset; from: string; to: string } | { ok: false; error: string } {
  const today = input.todayIso ?? new Date().toISOString().slice(0, 10);
  const preset = (input.preset?.trim() || "month") as PaymentPeriodPreset;
  if (!(PAYMENT_PERIOD_PRESETS as readonly string[]).includes(preset)) {
    return { ok: false, error: "Unknown date preset." };
  }

  const shift = (iso: string, days: number) => {
    const [year, month, day] = iso.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
  };

  if (preset === "today") return { ok: true, preset, from: today, to: today };
  if (preset === "week") return { ok: true, preset, from: shift(today, -6), to: today };
  if (preset === "month") return { ok: true, preset, from: `${today.slice(0, 7)}-01`, to: today };

  const from = input.from?.trim() ?? "";
  const to = input.to?.trim() ?? "";
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
  if (!validDate(from) || !validDate(to)) {
    return { ok: false, error: "Custom range requires valid from and to dates (YYYY-MM-DD)." };
  }
  if (from > to) return { ok: false, error: "From date cannot be after to date." };
  return { ok: true, preset, from, to };
}

/**
 * Production guard for sensitive financial configuration.
 * Encryption is mandatory in production and settlement-account activation stays
 * locked until an operator explicitly confirms gateway merchant config review.
 */
export function validateFinancialConfig(input: {
  nodeEnv?: string | null;
  encryptionKey?: string | null;
  activationApproved?: boolean | string | null;
}): {
  ok: boolean;
  errors: string[];
  activationAllowed: boolean;
} {
  const production = input.nodeEnv === "production";
  const errors: string[] = [];
  const key = input.encryptionKey?.trim() ?? "";
  if (production && key.length < 32) {
    errors.push("FINANCIAL_ENCRYPTION_KEY must be configured (at least 32 characters) in production.");
  }
  const approved =
    input.activationApproved === true ||
    String(input.activationApproved ?? "").trim().toLowerCase() === "true";
  const activationAllowed = !production || approved;
  return { ok: errors.length === 0, errors, activationAllowed };
}
