import { verifyWebhookSignature } from "../../payment-core";
import type {
  CreatePaymentInput,
  PaymentProvider,
  ProviderPayment,
  ProviderPaymentStatus,
  WebhookVerificationInput,
} from "../types";

/**
 * Deterministic in-memory provider for local development and tests.
 *
 * It lets the whole quotation -> schedule -> payment -> confirmation flow run
 * without YOUPI. It is never selected in production unless PAYMENT_PROVIDER is
 * explicitly set to "mock".
 */

const payments = new Map<string, ProviderPayment>();

function configuredStatus(): ProviderPaymentStatus {
  const requested = process.env.MOCK_PAYMENT_STATUS?.trim().toUpperCase();
  const allowed: ProviderPaymentStatus[] = [
    "INITIATED",
    "ACTIVE",
    "QUEUED",
    "PROCESSING",
    "SUCCESS",
    "OBSERVED_SUCCESS",
    "RECONCILED",
    "MANUAL_REVIEW",
    "FAILED",
    "EXPIRED",
    "CANCELLED",
  ];
  return allowed.includes(requested as ProviderPaymentStatus)
    ? (requested as ProviderPaymentStatus)
    : "MANUAL_REVIEW";
}

export const mockProvider: PaymentProvider = {
  id: "mock",

  isAvailable() {
    return (process.env.PAYMENTS_ENABLED ?? "true").trim().toLowerCase() !== "false";
  },

  defaultMethod() {
    return "MANUAL_UPI";
  },

  async createPayment(input: CreatePaymentInput): Promise<ProviderPayment> {
    const existing = [...payments.values()].find((payment) => payment.orderId === input.orderId);
    if (existing) return existing;

    const payment: ProviderPayment = {
      paymentId: `mock_${input.orderId}`,
      orderId: input.orderId,
      amount: input.amount,
      amountPaise: input.amountPaise,
      currency: "INR",
      status: configuredStatus(),
      method: "MANUAL_UPI",
      settlementState: "NOT_RECONCILED",
      checkoutUrl: `https://mock.youpi.local/checkout/${encodeURIComponent(input.orderId)}`,
      completedAt: null,
    };

    payments.set(payment.paymentId, payment);
    return payment;
  },

  async getPayment(paymentId: string) {
    return payments.get(paymentId) ?? null;
  },

  verifyWebhook(input: WebhookVerificationInput) {
    const secret = process.env.MOCK_WEBHOOK_SECRET?.trim();
    if (!secret) return false;
    return verifyWebhookSignature({ ...input, secret });
  },
};

/** Test helper: clears the in-memory store. */
export function resetMockPayments() {
  payments.clear();
}
