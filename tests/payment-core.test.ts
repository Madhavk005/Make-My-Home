import test from "node:test";
import assert from "node:assert/strict";
import {
  gatewayOrderIdForAttempt,
  isYoupiEvent,
  localStatusForEvent,
  localStatusForGatewayStatus,
  matchesPaymentAttempt,
  matchesRequestedCharge,
  paiseToRupees,
  rupeesToPaise,
  signWebhookBody,
  verifyWebhookSignature,
} from "../src/lib/payment-core";

test("rupeesToPaise converts rupee amounts without float drift", () => {
  assert.equal(rupeesToPaise("120"), 12_000);
  assert.equal(rupeesToPaise("120.5"), 12_050);
  assert.equal(rupeesToPaise("120.05"), 12_005);
  assert.equal(rupeesToPaise("99999999.99"), 9_999_999_999);
  // Float artefacts are refused rather than silently rounded into a charge.
  assert.throws(() => rupeesToPaise(0.1 + 0.2), /rupee value/);
});

test("rupeesToPaise rejects malformed or negative amounts", () => {
  for (const value of ["1.234", "-5", "abc", "1,000", "", "  "]) {
    assert.throws(() => rupeesToPaise(value), /rupee value/);
  }
});

test("paiseToRupees always renders two decimals", () => {
  assert.equal(paiseToRupees(12_000), "120.00");
  assert.equal(paiseToRupees(5), "0.05");
  assert.throws(() => paiseToRupees(-1), /non-negative/);
  assert.throws(() => paiseToRupees(1.5), /non-negative/);
});

test("a manual-UPI webhook never marks a quotation paid", () => {
  assert.equal(localStatusForEvent("MANUAL_REVIEW"), "review");
  assert.equal(localStatusForEvent("OBSERVED_SUCCESS"), "review");
  assert.equal(localStatusForEvent("SUCCESS"), "review");
  assert.equal(localStatusForEvent("RECONCILED"), "review");
});

test("failed, expired and cancelled outcomes free the quotation for a retry", () => {
  assert.equal(localStatusForEvent("FAILED"), "failed");
  assert.equal(localStatusForEvent("EXPIRED"), "failed");
  assert.equal(localStatusForEvent("CANCELLED"), "failed");
});

test("live gateway statuses map onto the same local states", () => {
  assert.equal(localStatusForGatewayStatus("INITIATED"), "pending");
  assert.equal(localStatusForGatewayStatus("ACTIVE"), "pending");
  assert.equal(localStatusForGatewayStatus("MANUAL_REVIEW"), "review");
  assert.equal(localStatusForGatewayStatus("RECONCILED"), "review");
  assert.equal(localStatusForGatewayStatus("EXPIRED"), "failed");
});

test("provider responses must match the stored payment identity and amount", () => {
  const expected = {
    paymentId: "payment-1",
    orderId: "order-1",
    amountPaise: 12_500,
    currency: "INR",
  };
  const response = { ...expected };

  assert.equal(matchesPaymentAttempt(response, expected), true);
  assert.equal(matchesPaymentAttempt({ ...response, orderId: "other-order" }, expected), false);
  assert.equal(matchesPaymentAttempt({ ...response, amountPaise: 12_499 }, expected), false);
  assert.equal(matchesPaymentAttempt({ ...response, currency: "USD" }, expected), false);
  assert.equal(matchesPaymentAttempt({ ...response, amountPaise: "12.5" }, expected), false);
});

test("a new gateway charge must match the order and amount we requested", () => {
  const expected = { orderId: "order-1", amountPaise: 12_500, currency: "INR" };

  // The create call has no payment id yet, so only the charge is checked.
  assert.equal(matchesRequestedCharge({ ...expected }, expected), true);

  assert.equal(matchesRequestedCharge({ ...expected, orderId: "order-2" }, expected), false);
  assert.equal(matchesRequestedCharge({ ...expected, amountPaise: 12_501 }, expected), false);
  assert.equal(matchesRequestedCharge({ ...expected, amountPaise: undefined }, expected), false);
  assert.equal(matchesRequestedCharge({ ...expected, currency: "USD" }, expected), false);

  // Refuse to compare against a non-INR or nonsensical expectation.
  assert.equal(matchesRequestedCharge(expected, { ...expected, currency: "USD" }), false);
  assert.equal(matchesRequestedCharge(expected, { ...expected, amountPaise: 0 }), false);
  assert.equal(matchesRequestedCharge(expected, { ...expected, amountPaise: 12.5 }), false);
});

test("isYoupiEvent accepts only documented outcomes", () => {
  assert.equal(isYoupiEvent("MANUAL_REVIEW"), true);
  assert.equal(isYoupiEvent("OBSERVED_SUCCESS"), true);
  assert.equal(isYoupiEvent("PAID"), false);
  assert.equal(isYoupiEvent(null), false);
});

test("webhook signature accepts the signed body and rejects tampering", () => {
  const secret = "test-webhook-secret";
  const body = JSON.stringify({ event: "MANUAL_REVIEW", paymentId: "p1", orderId: "o1" });
  const signature = `sha256=${signWebhookBody(secret, body)}`;

  assert.equal(
    verifyWebhookSignature({ secret, rawBody: body, signature }),
    true,
  );

  const tampered = body.replace("p1", "p2");
  assert.equal(
    verifyWebhookSignature({ secret, rawBody: tampered, signature }),
    false,
  );

  assert.equal(
    verifyWebhookSignature({ secret: "wrong-secret", rawBody: body, signature }),
    false,
  );

  assert.equal(verifyWebhookSignature({ secret, rawBody: body, signature: null }), false);
  assert.equal(verifyWebhookSignature({ secret: "", rawBody: body, signature }), false);
});

test("timestamped V2 signature is verified over timestamp and body", () => {
  const secret = "test-webhook-secret";
  const body = '{"event":"MANUAL_REVIEW"}';
  const timestamp = "1700000000000";
  const signatureV2 = `sha256=${signWebhookBody(secret, `${timestamp}.${body}`)}`;

  assert.equal(
    verifyWebhookSignature({ secret, rawBody: body, signature: null, signatureV2, timestamp }),
    true,
  );

  assert.equal(
    verifyWebhookSignature({
      secret,
      rawBody: body,
      signature: null,
      signatureV2,
      timestamp: "1700000000001",
    }),
    false,
  );
});

test("non-hex or wrong-length signatures are rejected without throwing", () => {
  const body = "{}";
  assert.equal(
    verifyWebhookSignature({ secret: "s", rawBody: body, signature: "sha256=zzzz" }),
    false,
  );
  assert.equal(
    verifyWebhookSignature({ secret: "s", rawBody: body, signature: "sha256=abcd" }),
    false,
  );
});

test("gateway order ids stay stable for the first attempt and change on retry", () => {
  const base = "MMH-Q-ENQ-1-S1-25000000";

  // A double-click must resolve to the same gateway session.
  assert.equal(gatewayOrderIdForAttempt(base, 1), base);

  // A rejected claim leaves the gateway session closed, so a retry has to use a
  // new idempotency key to open a new session.
  assert.equal(gatewayOrderIdForAttempt(base, 2), `${base}-R2`);
  assert.equal(gatewayOrderIdForAttempt(base, 3), `${base}-R3`);
  assert.notEqual(gatewayOrderIdForAttempt(base, 2), gatewayOrderIdForAttempt(base, 1));
});
