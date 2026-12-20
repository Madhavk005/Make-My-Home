/**
 * Pure reconciliation engine. Compares four separate records:
 *   1. MMH customer payments
 *   2. Gateway settlement line items
 *   3. Gateway settlement batches
 *   4. Actual bank credits
 *
 * Payment success alone is never treated as bank settlement.
 */

import type { ExceptionType } from "./finance-security";

export type ReconciliationPayment = {
  id: string;
  providerPaymentId: string | null;
  amountPaise: number;
  status: string;
  utr: string | null;
};

export type ReconciliationLineItem = {
  id: string;
  settlementId: string;
  settlementReference: string;
  settlementStatus: string;
  settlementGrossPaise: number;
  settlementFeePaise: number;
  settlementTaxPaise: number;
  settlementNetPaise: number;
  settlementBankCreditId: string | null;
  settlementBankAccountId: string | null;
  paymentId: string | null;
  gatewayPaymentId: string | null;
  amountPaise: number;
  feePaise: number;
  taxPaise: number;
  netPaise: number;
};

export type ReconciliationSettlement = {
  id: string;
  settlementReference: string;
  provider: string;
  status: string;
  grossAmountPaise: number;
  feePaise: number;
  taxPaise: number;
  netAmountPaise: number;
  destinationBankAccountId: string | null;
  bankCreditId: string | null;
  settledAt: string | null;
};

export type ReconciliationBankCredit = {
  id: string;
  bankAccountId: string;
  creditReference: string;
  amountPaise: number;
  creditedAt: string;
};

export type ReconciliationSeverity = "low" | "medium" | "high" | "critical";

export type ReconciliationFinding = {
  dedupeKey: string;
  exceptionType: ExceptionType;
  severity: ReconciliationSeverity;
  title: string;
  description: string;
  paymentId?: string | null;
  settlementId?: string | null;
  lineItemId?: string | null;
  bankCreditId?: string | null;
  bankAccountId?: string | null;
  expectedAmountPaise?: number | null;
  actualAmountPaise?: number | null;
  differencePaise?: number | null;
  details: Record<string, unknown>;
};

export function buildReconciliationFindings(input: {
  payments: ReconciliationPayment[];
  lineItems: ReconciliationLineItem[];
  settlements: ReconciliationSettlement[];
  bankCredits: ReconciliationBankCredit[];
  activeSettlementAccountId: string | null;
}): ReconciliationFinding[] {
  const findings: ReconciliationFinding[] = [];
  const push = (finding: ReconciliationFinding) => {
    if (!findings.some((item) => item.dedupeKey === finding.dedupeKey)) {
      findings.push(finding);
    }
  };

  const linkedCreditIds = new Set(
    input.settlements
      .map((settlement) => settlement.bankCreditId)
      .filter((id): id is string => Boolean(id)),
  );

  // 1. Customer payments must map to a settlement line item.
  for (const payment of input.payments) {
    if (payment.status !== "paid" && payment.status !== "refunded") continue;
    const line = input.lineItems.find(
      (item) =>
        item.paymentId === payment.id ||
        (payment.providerPaymentId && item.gatewayPaymentId === payment.providerPaymentId),
    );

    if (!line) {
      push({
        dedupeKey: `unsettled_payment:${payment.id}`,
        exceptionType: "unsettled_payment",
        severity: "high",
        title: "Paid payment has no gateway settlement line",
        description: `Payment ${payment.providerPaymentId ?? payment.id} is marked ${payment.status} in MMH but is not present in any gateway settlement record.`,
        paymentId: payment.id,
        expectedAmountPaise: payment.amountPaise,
        actualAmountPaise: 0,
        differencePaise: payment.amountPaise,
        details: { utr: payment.utr },
      });
      continue;
    }

    if (line.amountPaise !== payment.amountPaise) {
      push({
        dedupeKey: `amount_discrepancy:payment:${payment.id}:${line.id}`,
        exceptionType: "amount_discrepancy",
        severity: "high",
        title: "Payment amount differs from settlement line",
        description: `Payment amount ${payment.amountPaise} paise differs from settlement line amount ${line.amountPaise} paise.`,
        paymentId: payment.id,
        settlementId: line.settlementId,
        lineItemId: line.id,
        expectedAmountPaise: payment.amountPaise,
        actualAmountPaise: line.amountPaise,
        differencePaise: line.amountPaise - payment.amountPaise,
        details: { settlementReference: line.settlementReference },
      });
    }

    if (line.settlementStatus === "failed" || line.settlementStatus === "reversed") {
      const failed = line.settlementStatus === "failed";
      push({
        dedupeKey: `${failed ? "failed_settlement" : "reversed_settlement"}:${line.settlementId}`,
        exceptionType: "failed_settlement",
        severity: "critical",
        title: failed ? "Settlement failed" : "Settlement reversed",
        description: `Gateway settlement ${line.settlementReference} is marked ${line.settlementStatus} for payment ${payment.providerPaymentId ?? payment.id}.`,
        paymentId: payment.id,
        settlementId: line.settlementId,
        expectedAmountPaise: line.netPaise,
        actualAmountPaise: 0,
        differencePaise: line.netPaise,
        details: { settlementReference: line.settlementReference, settlementStatus: line.settlementStatus },
      });
    }
  }

  // 2. Gateway settlement integrity, bank credit matching and destination.
  const seenReferences = new Map<string, string>();
  for (const settlement of input.settlements) {
    const normalizedRef = settlement.settlementReference.trim().toLowerCase();
    if (seenReferences.has(normalizedRef)) {
      push({
        dedupeKey: `duplicate_settlement_reference:${normalizedRef}:${settlement.id}`,
        exceptionType: "duplicate_settlement_reference",
        severity: "high",
        title: "Duplicate settlement reference",
        description: `Settlement reference ${settlement.settlementReference} appears more than once.`,
        settlementId: settlement.id,
        expectedAmountPaise: settlement.netAmountPaise,
        details: { previousSettlementId: seenReferences.get(normalizedRef) },
      });
    } else {
      seenReferences.set(normalizedRef, settlement.id);
    }

    const expectedNet = settlement.grossAmountPaise - settlement.feePaise - settlement.taxPaise;
    if (settlement.netAmountPaise !== expectedNet) {
      push({
        dedupeKey: `fee_discrepancy:${settlement.id}`,
        exceptionType: "fee_discrepancy",
        severity: "high",
        title: "Settlement net does not match gross minus fees and taxes",
        description: `Settlement ${settlement.settlementReference} net is ${settlement.netAmountPaise} paise; gross minus fee and tax is ${expectedNet} paise.`,
        settlementId: settlement.id,
        expectedAmountPaise: expectedNet,
        actualAmountPaise: settlement.netAmountPaise,
        differencePaise: settlement.netAmountPaise - expectedNet,
        details: {
          grossAmountPaise: settlement.grossAmountPaise,
          feePaise: settlement.feePaise,
          taxPaise: settlement.taxPaise,
        },
      });
    }

    const lines = input.lineItems.filter((line) => line.settlementId === settlement.id);
    if (lines.length > 0) {
      const sumGross = lines.reduce((sum, line) => sum + line.amountPaise, 0);
      const sumNet = lines.reduce((sum, line) => sum + line.netPaise, 0);
      if (sumGross !== settlement.grossAmountPaise) {
        push({
          dedupeKey: `amount_discrepancy:settlement_gross:${settlement.id}`,
          exceptionType: "amount_discrepancy",
          severity: "high",
          title: "Settlement gross differs from line items",
          description: `Settlement ${settlement.settlementReference} gross is ${settlement.grossAmountPaise} paise but its line items total ${sumGross} paise.`,
          settlementId: settlement.id,
          expectedAmountPaise: settlement.grossAmountPaise,
          actualAmountPaise: sumGross,
          differencePaise: sumGross - settlement.grossAmountPaise,
          details: { lineCount: lines.length },
        });
      }
      if (sumNet !== settlement.netAmountPaise) {
        push({
          dedupeKey: `fee_discrepancy:settlement_lines:${settlement.id}`,
          exceptionType: "fee_discrepancy",
          severity: "medium",
          title: "Settlement net differs from line item net",
          description: `Settlement ${settlement.settlementReference} net is ${settlement.netAmountPaise} paise but line nets total ${sumNet} paise.`,
          settlementId: settlement.id,
          expectedAmountPaise: settlement.netAmountPaise,
          actualAmountPaise: sumNet,
          differencePaise: sumNet - settlement.netAmountPaise,
          details: { lineCount: lines.length },
        });
      }
    }

    if (
      input.activeSettlementAccountId &&
      settlement.status === "completed" &&
      settlement.destinationBankAccountId !== input.activeSettlementAccountId
    ) {
      push({
        dedupeKey: `wrong_destination:settlement:${settlement.id}`,
        exceptionType: "wrong_destination",
        severity: "critical",
        title: "Settlement destination is not the active settlement account",
        description: `Settlement ${settlement.settlementReference} points to a different bank account than the active settlement account.`,
        settlementId: settlement.id,
        bankAccountId: settlement.destinationBankAccountId,
        details: { activeSettlementAccountId: input.activeSettlementAccountId },
      });
    }

    if (settlement.status === "completed" && !settlement.bankCreditId) {
      push({
        dedupeKey: `missing_settlement:${settlement.id}`,
        exceptionType: "missing_settlement",
        severity: "high",
        title: "Completed settlement has no matching bank credit",
        description: `Settlement ${settlement.settlementReference} is marked completed but no bank credit has been matched to it.`,
        settlementId: settlement.id,
        expectedAmountPaise: settlement.netAmountPaise,
        actualAmountPaise: 0,
        differencePaise: settlement.netAmountPaise,
        details: { settlementReference: settlement.settlementReference },
      });
    }

    if (settlement.bankCreditId) {
      const credit = input.bankCredits.find((item) => item.id === settlement.bankCreditId);
      if (!credit) {
        push({
          dedupeKey: `missing_settlement:credit_link:${settlement.id}`,
          exceptionType: "missing_settlement",
          severity: "high",
          title: "Linked bank credit is missing",
          description: `Settlement ${settlement.settlementReference} links to a bank credit that no longer exists.`,
          settlementId: settlement.id,
          expectedAmountPaise: settlement.netAmountPaise,
          details: { bankCreditId: settlement.bankCreditId },
        });
      } else {
        if (credit.amountPaise !== settlement.netAmountPaise) {
          push({
            dedupeKey: `amount_discrepancy:bank_credit:${settlement.id}:${credit.id}`,
            exceptionType: "amount_discrepancy",
            severity: "high",
            title: "Bank credit amount differs from settlement net",
            description: `Settlement ${settlement.settlementReference} net is ${settlement.netAmountPaise} paise but the linked bank credit is ${credit.amountPaise} paise.`,
            settlementId: settlement.id,
            bankCreditId: credit.id,
            expectedAmountPaise: settlement.netAmountPaise,
            actualAmountPaise: credit.amountPaise,
            differencePaise: credit.amountPaise - settlement.netAmountPaise,
            details: { settlementReference: settlement.settlementReference, creditReference: credit.creditReference },
          });
        }
        if (
          settlement.destinationBankAccountId &&
          credit.bankAccountId !== settlement.destinationBankAccountId
        ) {
          push({
            dedupeKey: `wrong_destination:credit:${settlement.id}:${credit.id}`,
            exceptionType: "wrong_destination",
            severity: "critical",
            title: "Bank credit posted to a different account",
            description: `Settlement ${settlement.settlementReference} was destined for another bank account than the linked credit.`,
            settlementId: settlement.id,
            bankCreditId: credit.id,
            bankAccountId: credit.bankAccountId,
            details: {
              settlementBankAccountId: settlement.destinationBankAccountId,
              creditBankAccountId: credit.bankAccountId,
            },
          });
        }
      }
    }
  }

  // 3. Bank credits not matched to any settlement.
  for (const credit of input.bankCredits) {
    if (linkedCreditIds.has(credit.id)) continue;
    push({
      dedupeKey: `unmatched_bank_credit:${credit.id}`,
      exceptionType: "unmatched_bank_credit",
      severity: "medium",
      title: "Unmatched bank credit",
      description: `Bank credit ${credit.creditReference} (${credit.amountPaise} paise) is not matched to any gateway settlement.`,
      bankCreditId: credit.id,
      bankAccountId: credit.bankAccountId,
      actualAmountPaise: credit.amountPaise,
      details: { creditedAt: credit.creditedAt, creditReference: credit.creditReference },
    });
  }

  // Also catch failed/reversed settlements that had no line items.
  for (const settlement of input.settlements) {
    if (settlement.status !== "failed" && settlement.status !== "reversed") continue;
    const failed = settlement.status === "failed";
    const dedupeKey = `${failed ? "failed_settlement" : "reversed_settlement"}:${settlement.id}`;
    if (findings.some((finding) => finding.dedupeKey === dedupeKey)) continue;
    push({
      dedupeKey,
      exceptionType: "failed_settlement",
      severity: "critical",
      title: failed ? "Settlement failed" : "Settlement reversed",
      description: `Gateway settlement ${settlement.settlementReference} is marked ${settlement.status}.`,
      settlementId: settlement.id,
      expectedAmountPaise: settlement.netAmountPaise,
      actualAmountPaise: 0,
      differencePaise: settlement.netAmountPaise,
      details: {
        settlementReference: settlement.settlementReference,
        settlementStatus: settlement.status,
      },
    });
  }

  return findings;
}
