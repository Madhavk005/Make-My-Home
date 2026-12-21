/**
 * Pure helpers for direct SBI UPI Intent payments.
 *
 * No `server-only` marker, database access or environment reads live here, so
 * both the server service and unit tests can import this module. Merchant
 * identifiers are passed in after being read/validated by the server.
 */

export const DIRECT_UPI_PROVIDER = "direct_upi";
export const DIRECT_UPI_METHOD = "UPI_INTENT";
export const DIRECT_UPI_CURRENCY = "INR";

export type LocalPaymentStatus = "pending" | "review" | "paid" | "failed" | "refunded";

/** Logical states required for the direct-UPI customer/admin experience. */
export type DirectUpiLogicalState =
  | "PENDING"
  | "PENDING_VERIFICATION"
  | "PAID"
  | "FAILED"
  | "CANCELLED"
  | "REFUND_PENDING"
  | "REFUNDED";

export type DirectUpiConfig = {
  vpa: string;
  payeeName: string;
};

export type DirectUpiValidationFailure = {
  ok: false;
  code: string;
  error: string;
};

export type DirectUpiValidationResult<T> =
  | ({ ok: true } & T)
  | DirectUpiValidationFailure;

/**
 * UPI VPA format: handle@psp. Handles may contain letters, digits, dot,
 * underscore and hyphen; the PSP part starts with a letter. Deliberately
 * strict so a misconfigured env value can never inject URI parameters.
 */
const UPI_VPA_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/;
/** Controlled merchant payee name shown in the UPI app. */
const PAYEE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .&'()/_-]{1,49}$/;
const ATTEMPT_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/;
const UTR_PATTERN = /^[A-Z0-9]{6,64}$/;
const BANK_REFERENCE_PATTERN = /^[A-Z0-9][A-Z0-9/-]{3,79}$/;
const MAX_CREDITED_AMOUNT_PAISE = 9_999_999_999_999;

export function isValidUpiVpa(value: string): boolean {
  return UPI_VPA_PATTERN.test(value.trim());
}

export function normalizeUpiPayeeName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function isValidUpiPayeeName(value: string): boolean {
  return PAYEE_NAME_PATTERN.test(normalizeUpiPayeeName(value));
}

/** Validates and normalises the public merchant identifiers. */
export function validateDirectUpiConfig(input: {
  vpa?: string | null;
  payeeName?: string | null;
}): DirectUpiValidationResult<{ config: DirectUpiConfig }> {
  const vpa = (input.vpa ?? "").trim();
  if (!vpa) {
    return {
      ok: false,
      code: "UPI_NOT_CONFIGURED",
      error: "Merchant UPI ID is not configured.",
    };
  }
  if (!isValidUpiVpa(vpa)) {
    return {
      ok: false,
      code: "INVALID_UPI_VPA",
      error: "Merchant UPI ID is not a valid UPI VPA.",
    };
  }

  const rawPayee = input.payeeName ?? "";
  if (!rawPayee.trim()) {
    return {
      ok: false,
      code: "UPI_NOT_CONFIGURED",
      error: "Merchant payee name is not configured.",
    };
  }
  if (/[\u0000-\u001f\u007f]/.test(rawPayee)) {
    return {
      ok: false,
      code: "INVALID_UPI_PAYEE_NAME",
      error: "Merchant payee name contains invalid characters.",
    };
  }
  const payeeName = normalizeUpiPayeeName(rawPayee);
  if (!isValidUpiPayeeName(payeeName)) {
    return {
      ok: false,
      code: "INVALID_UPI_PAYEE_NAME",
      error:
        "Merchant payee name must be 2-50 characters using letters, digits, spaces and basic punctuation.",
    };
  }

  return { ok: true, config: { vpa, payeeName } };
}

export function formatPaiseForUpi(amountPaise: number): string {
  const whole = Math.floor(amountPaise / 100);
  const fraction = String(amountPaise % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}

export function validateDirectUpiAmountPaise(
  amountPaise: number,
): DirectUpiValidationResult<{ amountPaise: number; amount: string }> {
  if (
    !Number.isSafeInteger(amountPaise) ||
    amountPaise <= 0 ||
    amountPaise > MAX_CREDITED_AMOUNT_PAISE
  ) {
    return {
      ok: false,
      code: "INVALID_AMOUNT",
      error: "Payment amount must be a positive integer amount in paise.",
    };
  }
  return {
    ok: true,
    amountPaise,
    amount: formatPaiseForUpi(amountPaise),
  };
}

export function validateAttemptReference(
  value: string,
): DirectUpiValidationResult<{ reference: string }> {
  const reference = value.trim();
  if (!ATTEMPT_REFERENCE_PATTERN.test(reference)) {
    return {
      ok: false,
      code: "INVALID_REFERENCE",
      error: "Payment reference must be 1-50 characters using safe URI characters.",
    };
  }
  return { ok: true, reference };
}

/**
 * Builds a unique transaction reference for one attempt. One reference is
 * stored per attempt and used as the UPI `tn`; retries get a new suffix.
 */
export function buildAttemptReference(quoteReference: string, attemptId: string): string {
  const base =
    quoteReference
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 41) || "MMH";
  const suffix = attemptId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase() || "ATTEMPT";
  return `${base}-${suffix}`.slice(0, 50);
}

const UPI_DESCRIPTION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .,'()/_-]{0,49}$/;

export function normalizeUpiDescription(
  value: string,
): DirectUpiValidationResult<{ description: string }> {
  const description = value.trim().replace(/\s+/g, " ");
  if (!description) {
    return {
      ok: false,
      code: "UPI_NOT_CONFIGURED",
      error: "A UPI transaction description is required.",
    };
  }
  if (description.length > 50 || !UPI_DESCRIPTION_PATTERN.test(description)) {
    return {
      ok: false,
      code: "INVALID_UPI_DESCRIPTION",
      error:
        "UPI transaction description must be 1-50 characters using letters, digits, spaces and basic punctuation.",
    };
  }
  return { ok: true, description };
}

/**
 * Builds a safe, human-readable UPI note from the quotation reference. The
 * unique machine reference is sent separately as the standard UPI `tr` field.
 */
export function buildDirectUpiDescription(quoteReference: string): string {
  const cleaned =
    quoteReference
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "QUOTE";
  return `Payment ${cleaned}`.slice(0, 50);
}

export type UpiPlatform = "android" | "ios" | "desktop" | "unknown";

/**
 * Lightweight, UX-only platform hint. It never gates payment creation or
 * verification: the server always builds and validates the UPI Intent URI.
 */
export function detectUpiPlatform(userAgent: string | null | undefined): UpiPlatform {
  const ua = (userAgent ?? "").toLowerCase();
  if (!ua) return "unknown";
  if (ua.includes("android")) return "android";
  if (
    ua.includes("iphone") ||
    ua.includes("ipad") ||
    ua.includes("ipod")
  ) {
    return "ios";
  }
  if (
    ua.includes("windows") ||
    ua.includes("macintosh") ||
    ua.includes("mac os x") ||
    ua.includes("linux") ||
    ua.includes("cros")
  ) {
    return "desktop";
  }
  return "unknown";
}

/**
 * On Android, after the Pay Now click creates/resumes the attempt, attempt a
 * top-level handoff to the generic UPI Intent URI. The OS/browser remains
 * responsible for showing its installed compatible UPI app chooser. iOS and
 * desktop keep the explicit anchor/QR/copy fallbacks: iOS support depends on
 * the installed apps and browser handling of `upi://` links, and desktop has
 * no local UPI app.
 */
export function shouldAutoOpenUpiApp(platform: UpiPlatform): boolean {
  return platform === "android";
}

/**
 * Builds the standard UPI Intent URI:
 *
 *   upi://pay?pa=MERCHANT_VPA&pn=MERCHANT_NAME&am=AMOUNT&cu=INR&tr=REFERENCE&tn=DESCRIPTION
 *
 * All values are validated and encoded with URLSearchParams. Spaces are
 * emitted as %20 (equivalent URI encoding) for broad UPI app compatibility.
 * The amount, unique reference and description must be derived server-side
 * from the persisted milestone and attempt; never from browser input.
 */
export function buildDirectUpiIntent(input: {
  vpa?: string | null;
  payeeName?: string | null;
  amountPaise: number;
  reference: string;
  description?: string | null;
}): DirectUpiValidationResult<{
  uri: string;
  config: DirectUpiConfig;
  reference: string;
  description: string;
  amountPaise: number;
  amount: string;
}> {
  const configResult = validateDirectUpiConfig({
    vpa: input.vpa,
    payeeName: input.payeeName,
  });
  if (!configResult.ok) return configResult;

  const amountResult = validateDirectUpiAmountPaise(input.amountPaise);
  if (!amountResult.ok) return amountResult;

  const referenceResult = validateAttemptReference(input.reference);
  if (!referenceResult.ok) return referenceResult;

  const descriptionResult = normalizeUpiDescription(
    input.description?.trim() ? input.description : referenceResult.reference,
  );
  if (!descriptionResult.ok) return descriptionResult;

  const params = new URLSearchParams();
  params.set("pa", configResult.config.vpa);
  params.set("pn", configResult.config.payeeName);
  params.set("am", amountResult.amount);
  params.set("cu", DIRECT_UPI_CURRENCY);
  params.set("tr", referenceResult.reference);
  params.set("tn", descriptionResult.description);

  return {
    ok: true,
    uri: `upi://pay?${params.toString().replace(/\+/g, "%20")}`,
    config: configResult.config,
    reference: referenceResult.reference,
    description: descriptionResult.description,
    amountPaise: amountResult.amountPaise,
    amount: amountResult.amount,
  };
}

/** Normalises a UPI UTR/reference submitted by a customer or operator. */
export function normalizeUtr(value: string): DirectUpiValidationResult<{ utr: string }> {
  const utr = value.trim().replace(/\s+/g, "").toUpperCase();
  if (!UTR_PATTERN.test(utr)) {
    return {
      ok: false,
      code: "INVALID_UTR",
      error: "UPI reference (UTR) must be 6-64 letters or digits.",
    };
  }
  return { ok: true, utr };
}

export function normalizeBankTransactionReference(
  value: string,
): DirectUpiValidationResult<{ reference: string }> {
  const reference = value.trim().replace(/\s+/g, "").toUpperCase();
  if (!BANK_REFERENCE_PATTERN.test(reference)) {
    return {
      ok: false,
      code: "INVALID_BANK_REFERENCE",
      error: "SBI bank transaction reference must be 4-80 characters (letters, digits, - or /).",
    };
  }
  return { ok: true, reference };
}

/** True for a real `YYYY-MM-DD` calendar day (rejects e.g. 2026-02-31). */
export function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function validateDirectUpiTransactionDate(
  value: string,
  todayIso?: string,
): DirectUpiValidationResult<{ transactionDate: string }> {
  const transactionDate = value.trim();
  if (!isValidCalendarDate(transactionDate)) {
    return {
      ok: false,
      code: "INVALID_TRANSACTION_DATE",
      error: "Transaction date must be a valid YYYY-MM-DD calendar date.",
    };
  }
  if (todayIso && transactionDate > todayIso) {
    return {
      ok: false,
      code: "FUTURE_TRANSACTION_DATE",
      error: "Transaction date cannot be in the future.",
    };
  }
  return { ok: true, transactionDate };
}

export const DIRECT_UPI_EVIDENCE_TYPES = [
  "bank_statement",
  "bank_portal",
  "passbook",
  "other",
] as const;

export type DirectUpiEvidenceType = (typeof DIRECT_UPI_EVIDENCE_TYPES)[number];

export type DirectUpiEvidence = {
  utr: string;
  creditedAmountPaise: number;
  bankTransactionReference: string;
  transactionDate: string;
  statementReference: string;
  evidenceType: DirectUpiEvidenceType;
  notes: string | null;
};

export type DirectUpiEvidenceInput = {
  utr?: string | null;
  creditedAmountPaise?: number | null;
  bankTransactionReference?: string | null;
  transactionDate?: string | null;
  statementReference?: string | null;
  evidenceType?: string | null;
  notes?: string | null;
  todayIso?: string;
};

/**
 * Validates the evidence an authorised operator must provide before a direct
 * UPI payment can be settled: matched UTR, actual credited amount, SBI bank
 * transaction reference, transaction date and statement/bank evidence.
 */
export function validateDirectUpiEvidence(
  input: DirectUpiEvidenceInput,
): DirectUpiValidationResult<{ evidence: DirectUpiEvidence }> {
  const utrResult = normalizeUtr(input.utr ?? "");
  if (!utrResult.ok) return utrResult;

  const amountPaise = input.creditedAmountPaise;
  if (
    typeof amountPaise !== "number" ||
    !Number.isSafeInteger(amountPaise) ||
    amountPaise <= 0 ||
    amountPaise > MAX_CREDITED_AMOUNT_PAISE
  ) {
    return {
      ok: false,
      code: "INVALID_CREDITED_AMOUNT",
      error: "Actual credited amount must be a positive amount in paise.",
    };
  }

  const bankRefResult = normalizeBankTransactionReference(
    input.bankTransactionReference ?? "",
  );
  if (!bankRefResult.ok) return bankRefResult;

  const dateResult = validateDirectUpiTransactionDate(
    input.transactionDate ?? "",
    input.todayIso,
  );
  if (!dateResult.ok) return dateResult;

  const statementReference = (input.statementReference ?? "").trim();
  if (
    statementReference.length < 3 ||
    statementReference.length > 240 ||
    /[\u0000-\u001f\u007f]/.test(statementReference)
  ) {
    return {
      ok: false,
      code: "INVALID_STATEMENT_EVIDENCE",
      error: "Bank statement or bank evidence reference is required (3-240 characters).",
    };
  }

  const evidenceTypeRaw = (input.evidenceType ?? "bank_statement").trim().toLowerCase();
  if (!DIRECT_UPI_EVIDENCE_TYPES.includes(evidenceTypeRaw as DirectUpiEvidenceType)) {
    return {
      ok: false,
      code: "INVALID_EVIDENCE_TYPE",
      error: "Evidence type must be bank_statement, bank_portal, passbook or other.",
    };
  }

  const notes = input.notes?.trim() ? input.notes.trim() : null;
  if (notes && (notes.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(notes))) {
    return {
      ok: false,
      code: "INVALID_NOTES",
      error: "Verification notes must be at most 1000 characters of plain text.",
    };
  }

  return {
    ok: true,
    evidence: {
      utr: utrResult.utr,
      creditedAmountPaise: amountPaise,
      bankTransactionReference: bankRefResult.reference,
      transactionDate: dateResult.transactionDate,
      statementReference,
      evidenceType: evidenceTypeRaw as DirectUpiEvidenceType,
      notes,
    },
  };
}

/**
 * Checks the operator's evidence against the persisted attempt: INR only,
 * UTR exactly matches the customer's submission, and the credited amount
 * equals the expected milestone amount exactly (no partial settlement).
 */
export function validateDirectUpiSettlementMatch(input: {
  expectedAmountPaise: number;
  currency: string;
  submittedUtr: string | null | undefined;
  evidence: DirectUpiEvidence;
}): DirectUpiValidationResult<{ expectedAmountPaise: number }> {
  if (input.currency !== DIRECT_UPI_CURRENCY) {
    return {
      ok: false,
      code: "CURRENCY_MISMATCH",
      error: "Direct UPI payments are supported only in INR.",
    };
  }
  const submitted = normalizeUtr(input.submittedUtr ?? "");
  if (!submitted.ok) {
    return {
      ok: false,
      code: "UTR_NOT_SUBMITTED",
      error: "The customer has not submitted a UPI reference for this payment.",
    };
  }
  if (submitted.utr !== input.evidence.utr) {
    return {
      ok: false,
      code: "UTR_MISMATCH",
      error: "The UTR does not match the reference submitted by the customer.",
    };
  }
  if (input.evidence.creditedAmountPaise !== input.expectedAmountPaise) {
    return {
      ok: false,
      code: "AMOUNT_MISMATCH",
      error: "The credited amount must equal the expected milestone amount exactly.",
    };
  }
  return { ok: true, expectedAmountPaise: input.expectedAmountPaise };
}

/**
 * Maps the persisted payment row onto the logical direct-UPI state.
 *
 * `payments.status` remains the database enum (`pending`/`review`/`paid`/
 * `failed`/`refunded`). Cancellation is distinguished from rejection by the
 * cancellation marker, and an open manual refund request is surfaced as
 * REFUND_PENDING without completing the refund automatically.
 */
export function mapDirectUpiLogicalState(input: {
  status: string;
  cancelledAt?: string | null;
  hasPendingRefund?: boolean;
}): DirectUpiLogicalState {
  switch (input.status) {
    case "pending":
      return "PENDING";
    case "review":
      return "PENDING_VERIFICATION";
    case "paid":
      return input.hasPendingRefund ? "REFUND_PENDING" : "PAID";
    case "failed":
      return input.cancelledAt ? "CANCELLED" : "FAILED";
    case "refunded":
      return "REFUNDED";
    default:
      return "FAILED";
  }
}

export function directUpiLogicalStateLabel(state: DirectUpiLogicalState): string {
  switch (state) {
    case "PENDING":
      return "Awaiting UPI payment";
    case "PENDING_VERIFICATION":
      return "Awaiting bank verification";
    case "PAID":
      return "Paid (bank credit verified)";
    case "FAILED":
      return "Failed / rejected";
    case "CANCELLED":
      return "Cancelled";
    case "REFUND_PENDING":
      return "Refund pending";
    case "REFUNDED":
      return "Refunded";
  }
}

export type DirectUpiAttemptRecord = {
  paymentId: string;
  orderId: string | null;
  scheduleId: string | null;
  paymentReference: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  rawStatus: string;
  hasPendingRefund?: boolean;
  cancelledAt: string | null;
  utr: string | null;
  upiUri: string | null;
  upiVpa: string | null;
  payeeName: string | null;
  gatewayStatus: string | null;
  failureReason: string | null;
  clarificationRequestedAt: string | null;
  clarificationNote: string | null;
  createdAt: string;
  utrSubmittedAt: string | null;
  confirmedAt: string | null;
};

export type DirectUpiAttemptView = {
  paymentId: string;
  orderId: string | null;
  scheduleId: string | null;
  paymentReference: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  amount: number;
  currency: "INR";
  status: DirectUpiLogicalState;
  rawStatus: LocalPaymentStatus;
  utr: string | null;
  upiUri: string | null;
  upiVpa: string | null;
  payeeName: string | null;
  gatewayStatus: string | null;
  failureReason: string | null;
  clarificationRequestedAt: string | null;
  clarificationNote: string | null;
  cancelledAt: string | null;
  createdAt: string;
  utrSubmittedAt: string | null;
  confirmedAt: string | null;
  qrDataUrl?: string | null;
};

export function buildDirectUpiAttemptView(record: DirectUpiAttemptRecord): DirectUpiAttemptView {
  return {
    paymentId: record.paymentId,
    orderId: record.orderId,
    scheduleId: record.scheduleId,
    paymentReference: record.paymentReference,
    providerPaymentId: record.providerPaymentId,
    amountPaise: record.amountPaise,
    amount: record.amountPaise / 100,
    currency: DIRECT_UPI_CURRENCY,
    status: mapDirectUpiLogicalState({
      status: record.rawStatus,
      cancelledAt: record.cancelledAt,
      hasPendingRefund: record.hasPendingRefund,
    }),
    rawStatus: record.rawStatus as LocalPaymentStatus,
    utr: record.utr,
    upiUri: record.upiUri,
    upiVpa: record.upiVpa,
    payeeName: record.payeeName,
    gatewayStatus: record.gatewayStatus,
    failureReason: record.failureReason,
    clarificationRequestedAt: record.clarificationRequestedAt,
    clarificationNote: record.clarificationNote,
    cancelledAt: record.cancelledAt,
    createdAt: record.createdAt,
    utrSubmittedAt: record.utrSubmittedAt,
    confirmedAt: record.confirmedAt,
  };
}

/** Formats today's date in India (IST) as YYYY-MM-DD for transaction-date checks. */
export function todayIsoInIndia(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
