/**
 * Pure finance validation helpers for refunds and reconciliation.
 * Unit-testable without `server-only` or DB access.
 */

export function validateRefundRequest(input: {
  paymentStatus: string;
  paidPaise: number;
  alreadyRefundedPaise: number;
  requestedPaise: number;
  reason: string;
}): { ok: true; remainingRefundablePaise: number; fullyRefunded: boolean } | { ok: false; error: string } {
  if (input.paymentStatus !== "paid" && input.paymentStatus !== "refunded") {
    return { ok: false, error: "Only settled payments can be refunded." };
  }

  if (!Number.isInteger(input.requestedPaise) || input.requestedPaise <= 0) {
    return { ok: false, error: "Refund amount must be a positive integer in paise." };
  }

  const remaining = Math.max(0, input.paidPaise - input.alreadyRefundedPaise);
  if (remaining <= 0) {
    return { ok: false, error: "This payment has already been fully refunded." };
  }

  if (input.requestedPaise > remaining) {
    return {
      ok: false,
      error: "Refund amount cannot exceed the remaining refundable balance.",
    };
  }

  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 500) {
    return { ok: false, error: "Please provide a clear refund reason (3–500 characters)." };
  }

  return {
    ok: true,
    remainingRefundablePaise: remaining - input.requestedPaise,
    fullyRefunded: input.requestedPaise === remaining,
  };
}

export function validateRefundApproval(input: {
  requestedBy: string | null;
  approverEmail: string;
  bankReference?: string | null;
  gatewayRefundId?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (
    !input.requestedBy ||
    input.requestedBy.trim().toLowerCase() === input.approverEmail.trim().toLowerCase()
  ) {
    return { ok: false, error: "A different authorized operator must process this refund." };
  }
  const evidence = input.bankReference?.trim() || input.gatewayRefundId?.trim();
  if (!evidence || evidence.length < 3 || evidence.length > 200) {
    return { ok: false, error: "A bank or gateway refund reference is required as evidence." };
  }
  return { ok: true };
}

export function validateRefundRejection(input: {
  requestedBy: string | null;
  actorEmail: string;
  reason: string;
}): { ok: true } | { ok: false; error: string } {
  if (
    !input.requestedBy ||
    input.requestedBy.trim().toLowerCase() === input.actorEmail.trim().toLowerCase()
  ) {
    return { ok: false, error: "A different authorized operator must review this request." };
  }
  if (input.reason.trim().length < 3 || input.reason.trim().length > 500) {
    return { ok: false, error: "Please provide a rejection reason (3–500 characters)." };
  }
  return { ok: true };
}

export type ReconciliationStatus = "unreconciled" | "matched" | "discrepancy";

export function isReconciliationStatus(value: unknown): value is ReconciliationStatus {
  return value === "unreconciled" || value === "matched" || value === "discrepancy";
}

/**
 * A reconciled payment must point at evidence, not just an operator assertion.
 * Marking a payment `matched` therefore requires a bank/statement reference,
 * either supplied now or already recorded on the payment.
 */
export function validateReconciliation(input: {
  reconciliationStatus: ReconciliationStatus;
  bankReference?: string | null;
  existingBankReference?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (input.reconciliationStatus !== "matched") {
    return { ok: true };
  }

  const evidence =
    input.bankReference?.trim() || input.existingBankReference?.trim() || "";
  if (evidence.length < 3 || evidence.length > 200) {
    return {
      ok: false,
      error: "A bank or statement reference is required to mark a payment matched.",
    };
  }

  return { ok: true };
}
