import test from "node:test";
import assert from "node:assert/strict";
import {
  canAdminTransitionOrder,
  isOrderStatus,
  ORDER_STATUS_LABELS,
} from "../src/lib/order-core";

test("order statuses include every database status", () => {
  for (const status of ["pending", "confirmed", "processing", "fulfilled", "cancelled", "refunded"]) {
    assert.equal(isOrderStatus(status), true);
    assert.ok(ORDER_STATUS_LABELS[status as keyof typeof ORDER_STATUS_LABELS]);
  }
  assert.equal(isOrderStatus("paid"), false);
  assert.equal(isOrderStatus(null), false);
});

test("an unpaid pending or confirmed order can be cancelled", () => {
  assert.deepEqual(
    canAdminTransitionOrder({ from: "pending", to: "cancelled", paidPaise: 0 }),
    { allowed: true },
  );
  assert.deepEqual(
    canAdminTransitionOrder({ from: "confirmed", to: "cancelled", paidPaise: 0 }),
    { allowed: true },
  );
});

test("an order with verified money cannot be cancelled from admin", () => {
  const result = canAdminTransitionOrder({
    from: "confirmed",
    to: "cancelled",
    paidPaise: 100_000,
  });
  assert.equal(result.allowed, false);
});

test("fulfilment requires confirmed/in-progress and verified payment", () => {
  assert.deepEqual(
    canAdminTransitionOrder({ from: "confirmed", to: "processing", paidPaise: 0 }),
    { allowed: true },
  );
  assert.deepEqual(
    canAdminTransitionOrder({ from: "processing", to: "fulfilled", paidPaise: 50_000 }),
    { allowed: true },
  );
  assert.equal(
    canAdminTransitionOrder({ from: "processing", to: "fulfilled", paidPaise: 0 }).allowed,
    false,
  );
  assert.equal(
    canAdminTransitionOrder({ from: "pending", to: "fulfilled", paidPaise: 50_000 }).allowed,
    false,
  );
});

test("payment-owned statuses cannot be set manually", () => {
  for (const to of ["pending", "confirmed", "refunded"]) {
    assert.equal(
      canAdminTransitionOrder({ from: "confirmed", to, paidPaise: 0 }).allowed,
      false,
    );
  }
  assert.equal(
    canAdminTransitionOrder({ from: "fulfilled", to: "fulfilled", paidPaise: 1 }).allowed,
    false,
  );
});
