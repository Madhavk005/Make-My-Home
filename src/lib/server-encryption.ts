import "server-only";

import {
  accountFingerprint,
  decryptSensitive,
  encryptSensitive,
  validateFinancialConfig,
} from "./finance-security";

/**
 * Server-only access to the financial encryption key.
 *
 * The key is read from `FINANCIAL_ENCRYPTION_KEY` and is never sent to the
 * browser or logged. Production startup/env checks require it to be present.
 */
export function getFinancialEncryptionKey(): string {
  const key = process.env.FINANCIAL_ENCRYPTION_KEY?.trim();
  if (!key) {
    throw new Error("FINANCIAL_ENCRYPTION_KEY is not configured.");
  }
  return key;
}

export function encryptAccountNumber(accountNumber: string): string {
  return encryptSensitive(accountNumber, getFinancialEncryptionKey());
}

export function decryptAccountNumber(encrypted: string): string {
  return decryptSensitive(encrypted, getFinancialEncryptionKey());
}

export function computeAccountFingerprint(input: {
  ifsc: string;
  accountNumber: string;
}): string {
  return accountFingerprint(input, getFinancialEncryptionKey());
}

export function getProductionActivationGate(): {
  activationAllowed: boolean;
  errors: string[];
} {
  const config = validateFinancialConfig({
    nodeEnv: process.env.NODE_ENV,
    encryptionKey: process.env.FINANCIAL_ENCRYPTION_KEY,
    activationApproved: process.env.YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED,
  });
  return { activationAllowed: config.activationAllowed, errors: config.errors };
}
