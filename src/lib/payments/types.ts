/**
 * Provider-independent payment contracts.
 *
 * Business code (quotations, schedules, orders) depends on these types, never
 * on a specific gateway. Adding Razorpay/Cashfree later means writing one new
 * adapter, not rewriting the checkout or finance modules.
 */

export type ProviderId = "youpi" | "mock";

export type ProviderPaymentStatus =
  | "INITIATED"
  | "ACTIVE"
  | "QUEUED"
  | "PROCESSING"
  | "SUCCESS"
  | "OBSERVED_SUCCESS"
  | "RECONCILED"
  | "MANUAL_REVIEW"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED";

export type ProviderPayment = {
  paymentId: string;
  orderId: string;
  amount: string;
  amountPaise?: number;
  currency: string;
  status: ProviderPaymentStatus;
  checkoutUrl?: string;
  method?: string;
  settlementState?: string;
  completedAt?: string | null;
};

export type CreatePaymentInput = {
  orderId: string;
  amount: string;
  amountPaise: number;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  description?: string;
  returnUrl?: string;
  metadata?: Record<string, string>;
};

export type WebhookVerificationInput = {
  rawBody: string;
  signature: string | null;
  signatureV2?: string | null;
  timestamp?: string | null;
};

export interface PaymentProvider {
  readonly id: ProviderId;
  /** True only when the provider is switched on and has usable credentials. */
  isAvailable(): boolean;
  /** Default collection method for this provider (e.g. MANUAL_UPI). */
  defaultMethod(): string;
  /** Must be idempotent on `orderId`. */
  createPayment(input: CreatePaymentInput): Promise<ProviderPayment>;
  getPayment(paymentId: string): Promise<ProviderPayment | null>;
  verifyWebhook(input: WebhookVerificationInput): boolean;
}
