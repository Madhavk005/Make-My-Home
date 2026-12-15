/**
 * Pure order status rules. No `server-only` or DB access so they can be
 * unit-tested directly.
 */

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "fulfilled",
  "cancelled",
  "refunded",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Pending payment",
  confirmed: "Confirmed",
  processing: "In progress",
  fulfilled: "Fulfilled",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && ORDER_STATUSES.includes(value as OrderStatus);
}

/**
 * Rules for manual status changes from the admin orders screen.
 *
 * Financial states are owned by the payment/refund flows, so admins may only
 * move an order forward through fulfilment or cancel an unpaid order. An order
 * with any verified money cannot be cancelled here — it must be refunded.
 */
export function canAdminTransitionOrder(input: {
  from: string;
  to: string;
  paidPaise: number;
}): { allowed: true } | { allowed: false; reason: string } {
  const { from, to } = input;
  const paidPaise = Math.max(0, Math.round(input.paidPaise));

  if (!isOrderStatus(to)) {
    return { allowed: false, reason: "Unknown order status." };
  }
  if (from === to) {
    return { allowed: false, reason: "Order is already in that status." };
  }

  if (to === "fulfilled") {
    if (from !== "confirmed" && from !== "processing") {
      return {
        allowed: false,
        reason: "Only confirmed or in-progress orders can be marked fulfilled.",
      };
    }
    if (paidPaise <= 0) {
      return { allowed: false, reason: "An order cannot be fulfilled before payment is verified." };
    }
    return { allowed: true };
  }

  if (to === "processing") {
    return from === "confirmed"
      ? { allowed: true }
      : { allowed: false, reason: "Only confirmed orders can move into progress." };
  }

  if (to === "cancelled") {
    if (from !== "pending" && from !== "confirmed" && from !== "processing") {
      return { allowed: false, reason: "This order can no longer be cancelled." };
    }
    if (paidPaise > 0) {
      return {
        allowed: false,
        reason: "This order has verified payments. Process a refund instead of cancelling.",
      };
    }
    return { allowed: true };
  }

  if (to === "pending" || to === "confirmed" || to === "refunded") {
    return {
      allowed: false,
      reason: "This status is controlled by the payment and refund flows.",
    };
  }

  return { allowed: false, reason: "This status change is not permitted." };
}
