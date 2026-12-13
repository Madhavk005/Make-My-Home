import "server-only";

import {
  createYoupiPayment,
  getYoupiConfig,
  getYoupiPayment,
  isPaymentCheckoutAvailable as isYoupiCheckoutAvailable,
  verifyYoupiWebhook,
  YOUPI_PROVIDER,
} from "../youpi";
import { mockProvider } from "./providers/mock";
import type {
  CreatePaymentInput,
  PaymentProvider,
  ProviderPayment,
  WebhookVerificationInput,
} from "./types";

/**
 * Provider registry.
 *
 * `PAYMENT_PROVIDER=mock` selects the local provider. Anything else uses YOUPI.
 * The mock provider is refused in production so a misconfigured deployment can
 * never pretend to collect money.
 */

const youpiProvider: PaymentProvider = {
  id: YOUPI_PROVIDER as "youpi",

  isAvailable() {
    return isYoupiCheckoutAvailable();
  },

  defaultMethod() {
    return getYoupiConfig().method;
  },

  async createPayment(input: CreatePaymentInput): Promise<ProviderPayment> {
    const payment = await createYoupiPayment({
      orderId: input.orderId,
      amount: input.amount,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerEmail: input.customerEmail,
      description: input.description,
      returnUrl: input.returnUrl,
      metadata: input.metadata,
    });

    return {
      ...payment,
      amountPaise:
        typeof payment.amountPaise === "number"
          ? payment.amountPaise
          : Number(payment.amountPaise ?? input.amountPaise),
    };
  },

  async getPayment(paymentId: string) {
    const payment = await getYoupiPayment(paymentId);
    if (!payment) return null;
    return {
      ...payment,
      amountPaise:
        typeof payment.amountPaise === "number"
          ? payment.amountPaise
          : Number(payment.amountPaise ?? 0),
    };
  },

  verifyWebhook(input: WebhookVerificationInput) {
    return verifyYoupiWebhook(input);
  },
};

export function getPaymentProvider(): PaymentProvider {
  const requested = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();

  if (requested === "mock") {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "PAYMENT_PROVIDER=mock is not allowed in production. Falling back to YOUPI.",
      );
      return youpiProvider;
    }
    return mockProvider;
  }

  return youpiProvider;
}

/** True when the customer may be offered the online checkout. */
export function isPaymentCheckoutAvailable(): boolean {
  return getPaymentProvider().isAvailable();
}

export function getProviderDefaultMethod(): string {
  return getPaymentProvider().defaultMethod();
}

export { mockProvider };
export type { CreatePaymentInput, PaymentProvider, ProviderPayment, WebhookVerificationInput };
