import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildAttemptReference,
  buildDirectUpiAttemptView,
  buildDirectUpiDescription,
  buildDirectUpiIntent,
  detectUpiPlatform,
  formatPaiseForUpi,
  mapDirectUpiLogicalState,
  normalizeUtr,
  shouldAutoOpenUpiApp,
  validateDirectUpiAmountPaise,
  validateDirectUpiConfig,
  validateDirectUpiEvidence,
  validateDirectUpiSettlementMatch,
  validateDirectUpiTransactionDate,
} from "../src/lib/direct-upi-core";
import { generateUpiQrDataUrl } from "../src/lib/direct-upi-qr";
import { QuotePayment } from "../src/components/quote-payment";

const VPA = "merchant@okaxis";
const PAYEE = "Make My Home";

test("regression 1: builds the standard UPI Intent URI from server-derived values", () => {
  const result = buildDirectUpiIntent({
    vpa: VPA,
    payeeName: PAYEE,
    amountPaise: 123_450,
    reference: "MMH-2026-000001-ABCDEF12",
    description: buildDirectUpiDescription("MMH-2026-000001"),
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.ok(result.uri.startsWith("upi://pay?"));
  const params = new URLSearchParams(result.uri.slice("upi://pay?".length));
  assert.equal(params.get("pa"), VPA);
  assert.equal(params.get("pn"), "Make My Home");
  assert.equal(params.get("am"), "1234.50");
  assert.equal(params.get("cu"), "INR");
  assert.equal(params.get("tr"), "MMH-2026-000001-ABCDEF12");
  assert.equal(params.get("tn"), "Payment MMH-2026-000001");
  assert.equal(result.reference, "MMH-2026-000001-ABCDEF12");
  assert.equal(result.description, "Payment MMH-2026-000001");
  assert.equal(result.amount, "1234.50");
  assert.equal(result.amountPaise, 123_450);
  // Spaces are percent-encoded rather than "+" for UPI app compatibility.
  assert.equal(result.uri.includes("+"), false);
  assert.ok(result.uri.includes("pn=Make%20My%20Home"));
  assert.ok(result.uri.includes("tn=Payment%20MMH-2026-000001"));

  // Without a description, the safe reference itself is used as the note.
  const fallback = buildDirectUpiIntent({
    vpa: VPA,
    payeeName: PAYEE,
    amountPaise: 1,
    reference: "MMH-REF-1",
  });
  assert.equal(fallback.ok, true);
  if (fallback.ok) {
    const fallbackParams = new URLSearchParams(fallback.uri.slice("upi://pay?".length));
    assert.equal(fallbackParams.get("am"), "0.01");
    assert.equal(fallbackParams.get("tr"), "MMH-REF-1");
    assert.equal(fallbackParams.get("tn"), "MMH-REF-1");
  }
});

test("regression 1b: parameter values are safely URI-encoded and hostile descriptions are rejected", () => {
  const encoded = buildDirectUpiIntent({
    vpa: VPA,
    payeeName: "Make & Home's (India)",
    amountPaise: 100_000,
    reference: "MMH-2026-000001-ABCDEF12",
    description: "Payment MMH/2026-000001, Phase 1",
  });
  assert.equal(encoded.ok, true);
  if (!encoded.ok) return;
  assert.equal(encoded.uri.includes(" "), false);
  assert.equal(encoded.uri.includes("&pa="), false);
  assert.equal(encoded.uri.split("&").length, 6);
  const params = new URLSearchParams(encoded.uri.slice("upi://pay?".length));
  assert.equal(params.get("pn"), "Make & Home's (India)");
  assert.equal(params.get("tn"), "Payment MMH/2026-000001, Phase 1");
  assert.equal(params.get("cu"), "INR");
  assert.equal(params.get("am"), "1000.00");

  for (const description of ["bad&am=1", "x".repeat(51), "Bad\u0000Note"]) {
    const rejected = buildDirectUpiIntent({
      vpa: VPA,
      payeeName: PAYEE,
      amountPaise: 100_000,
      reference: "MMH-REF-1",
      description,
    });
    assert.equal(rejected.ok, false, `expected description ${JSON.stringify(description)} to fail`);
  }

  const normalized = buildDirectUpiIntent({
    vpa: VPA,
    payeeName: PAYEE,
    amountPaise: 100_000,
    reference: "MMH-REF-1",
    description: "  Payment\n  Phase 1  ",
  });
  assert.equal(normalized.ok, true);
  if (normalized.ok) {
    assert.equal(
      new URLSearchParams(normalized.uri.slice("upi://pay?".length)).get("tn"),
      "Payment Phase 1",
    );
  }

  const sanitized = buildDirectUpiDescription("MMH&am=1.00?pa=x@y/2026");
  assert.match(sanitized, /^Payment MMH-am-1\.00-pa-x-y-2026$/);
});

test("regression 1c: platform hints choose safe handoff without faking app detection", () => {
  assert.equal(detectUpiPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)"), "android");
  assert.equal(detectUpiPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"), "ios");
  assert.equal(detectUpiPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "desktop");
  assert.equal(detectUpiPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "desktop");
  assert.equal(detectUpiPlatform(""), "unknown");

  // Only Android auto-initiates the generic UPI Intent after Pay Now; iOS,
  // desktop and unknown platforms rely on the explicit anchor/QR/copy actions.
  assert.equal(shouldAutoOpenUpiApp("android"), true);
  assert.equal(shouldAutoOpenUpiApp("ios"), false);
  assert.equal(shouldAutoOpenUpiApp("desktop"), false);
  assert.equal(shouldAutoOpenUpiApp("unknown"), false);
});

test("regression 2: rejects an invalid or parameter-injecting merchant UPI ID", () => {
  for (const vpa of [
    "",
    "not-a-vpa",
    "merchant@",
    "@okaxis",
    "merchant@okaxis&pa=attacker@bank",
    "merchant@ok axis",
    "merchant@1bad",
  ]) {
    const config = validateDirectUpiConfig({ vpa, payeeName: PAYEE });
    assert.equal(config.ok, false, `expected ${JSON.stringify(vpa)} to be rejected`);
  }

  const intent = buildDirectUpiIntent({
    vpa: "merchant@okaxis?am=1.00",
    payeeName: PAYEE,
    amountPaise: 100_000,
    reference: "REF-1",
  });
  assert.equal(intent.ok, false);
  if (!intent.ok) assert.equal(intent.code, "INVALID_UPI_VPA");

  const badPayee = validateDirectUpiConfig({ vpa: VPA, payeeName: "Merchant\n&am=1" });
  assert.equal(badPayee.ok, false);
  if (!badPayee.ok) assert.equal(badPayee.code, "INVALID_UPI_PAYEE_NAME");
});

test("regression 3: rejects incorrect amounts and formats paise without float drift", () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000_000_000]) {
    const result = validateDirectUpiAmountPaise(bad);
    assert.equal(result.ok, false, `expected ${bad} to be rejected`);
  }
  assert.equal(formatPaiseForUpi(1), "0.01");
  assert.equal(formatPaiseForUpi(100_000), "1000.00");
  assert.equal(formatPaiseForUpi(9_999_999_999_999), "99999999999.99");

  const intent = buildDirectUpiIntent({
    vpa: VPA,
    payeeName: PAYEE,
    amountPaise: 0,
    reference: "REF-1",
  });
  assert.equal(intent.ok, false);
  if (!intent.ok) assert.equal(intent.code, "INVALID_AMOUNT");
});

test("regression 4: missing merchant configuration disables URI generation", () => {
  for (const input of [
    { vpa: "", payeeName: PAYEE },
    { vpa: VPA, payeeName: "" },
    { vpa: null, payeeName: null },
    { vpa: undefined, payeeName: undefined },
  ]) {
    const config = validateDirectUpiConfig(input);
    assert.equal(config.ok, false);
    if (!config.ok) assert.equal(config.code, "UPI_NOT_CONFIGURED");
  }

  const intent = buildDirectUpiIntent({
    vpa: "",
    payeeName: PAYEE,
    amountPaise: 100_000,
    reference: "REF-1",
  });
  assert.equal(intent.ok, false);
  if (!intent.ok) assert.equal(intent.code, "UPI_NOT_CONFIGURED");
});

test("regression 5: each attempt gets a unique, safe UPI transaction reference", () => {
  const a = buildAttemptReference("MMH-2026-000001", "11111111-aaaa-bbbb-cccc-111111111111");
  const b = buildAttemptReference("MMH-2026-000001", "22222222-aaaa-bbbb-cccc-222222222222");
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/);
  assert.match(b, /^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/);
  assert.ok(a.length <= 50);
  assert.ok(b.length <= 50);

  // Hostile quote reference characters cannot inject URI parameters.
  const sanitized = buildAttemptReference("MMH&am=1.00?pa=x@y", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
  assert.equal(sanitized.includes("&"), false);
  assert.equal(sanitized.includes("?"), false);
  assert.equal(sanitized.includes("="), false);
});

test("regression 6/7: UTR/evidence validation and exact settlement matching", () => {
  assert.deepEqual(normalizeUtr("  ab12cd34 "), { ok: true, utr: "AB12CD34" });
  assert.equal(normalizeUtr("abc").ok, false);
  assert.equal(normalizeUtr("AB12-CD34").ok, false);

  assert.equal(normalizeUtr("ab12cd34").ok, true);
  const evidence = validateDirectUpiEvidence({
    utr: "ab12cd34",
    creditedAmountPaise: 100_000,
    bankTransactionReference: "SBI/2026/00123",
    transactionDate: "2026-02-28",
    statementReference: "Statement 2026-02-28 row 12",
    evidenceType: "bank_statement",
    todayIso: "2026-03-01",
  });
  assert.equal(evidence.ok, true);
  if (!evidence.ok) return;
  assert.equal(evidence.evidence.utr, "AB12CD34");
  assert.equal(evidence.evidence.bankTransactionReference, "SBI/2026/00123");

  const base = { expectedAmountPaise: 100_000, currency: "INR", submittedUtr: "AB12CD34" };
  assert.equal(validateDirectUpiSettlementMatch({ ...base, evidence: evidence.evidence }).ok, true);
  assert.equal(
    validateDirectUpiSettlementMatch({
      ...base,
      evidence: { ...evidence.evidence, creditedAmountPaise: 99_999 },
    }).ok,
    false,
  );
  assert.equal(
    validateDirectUpiSettlementMatch({
      ...base,
      evidence: { ...evidence.evidence, utr: "ZZ99ZZ99" },
    }).ok,
    false,
  );
  assert.equal(
    validateDirectUpiSettlementMatch({
      ...base,
      currency: "USD",
      evidence: evidence.evidence,
    }).ok,
    false,
  );
  assert.equal(
    validateDirectUpiSettlementMatch({
      ...base,
      submittedUtr: null,
      evidence: evidence.evidence,
    }).ok,
    false,
  );

  assert.equal(validateDirectUpiTransactionDate("2026-02-31", "2026-03-01").ok, false);
  assert.equal(validateDirectUpiTransactionDate("2026-03-02", "2026-03-01").ok, false);
  assert.equal(validateDirectUpiTransactionDate("2026-03-01", "2026-03-01").ok, true);
});

test("regression 10/13/14: logical states never let a customer claim become paid", () => {
  assert.equal(mapDirectUpiLogicalState({ status: "pending" }), "PENDING");
  assert.equal(mapDirectUpiLogicalState({ status: "review" }), "PENDING_VERIFICATION");
  assert.equal(mapDirectUpiLogicalState({ status: "paid" }), "PAID");
  assert.equal(mapDirectUpiLogicalState({ status: "paid", hasPendingRefund: true }), "REFUND_PENDING");
  assert.equal(mapDirectUpiLogicalState({ status: "failed" }), "FAILED");
  assert.equal(
    mapDirectUpiLogicalState({ status: "failed", cancelledAt: "2026-01-01T00:00:00.000Z" }),
    "CANCELLED",
  );
  assert.equal(mapDirectUpiLogicalState({ status: "refunded" }), "REFUNDED");

  const view = buildDirectUpiAttemptView({
    paymentId: "p1",
    orderId: "o1",
    scheduleId: "s1",
    paymentReference: "MMH-REF-1",
    providerPaymentId: "dupi_1",
    amountPaise: 100_000,
    rawStatus: "review",
    cancelledAt: null,
    utr: "AB12CD34",
    upiUri: "upi://pay?pa=x%40y&pn=X&am=1000.00&cu=INR&tn=MMH-REF-1",
    upiVpa: VPA,
    payeeName: PAYEE,
    gatewayStatus: "AWAITING_VERIFICATION",
    failureReason: null,
    clarificationRequestedAt: null,
    clarificationNote: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    utrSubmittedAt: "2026-01-01T00:01:00.000Z",
    confirmedAt: null,
  });
  assert.equal(view.status, "PENDING_VERIFICATION");
  assert.equal(view.currency, "INR");
  assert.equal(view.confirmedAt, null);
});

test("regression 16: QR fallback encodes only a validated UPI Intent URI", async () => {
  const uri =
    "upi://pay?pa=merchant%40okaxis&pn=Make%20My%20Home&am=1000.00&cu=INR&tn=MMH-REF-1";
  const dataUrl = await generateUpiQrDataUrl(uri);
  assert.ok(dataUrl.startsWith("data:image/png;base64,"));
  const same = await generateUpiQrDataUrl(uri);
  assert.equal(same, dataUrl);
  const png = Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

  await assert.rejects(() => generateUpiQrDataUrl("https://evil.example/pay"));
  await assert.rejects(() => generateUpiQrDataUrl("upi://pay?pa=x&pn=Bad\nName"));
});

function renderCheckout(overrides: {
  payment?: "pending" | "review";
  qr?: string | null;
  directUpiAvailable?: boolean;
}) {
  const paymentState = overrides.payment ?? "pending";
  const uri =
    "upi://pay?pa=merchant%40okaxis&pn=Make%20My%20Home&am=1000.00&cu=INR&tr=MMH-2026-000001-ABCDEF12&tn=Payment%20MMH-2026-000001";
  const attempt = {
    paymentId: "11111111-1111-1111-1111-111111111111",
    orderId: "22222222-2222-2222-2222-222222222222",
    scheduleId: "33333333-3333-3333-3333-333333333333",
    paymentReference: "MMH-2026-000001-ABCDEF12",
    providerPaymentId: "dupi_test",
    amountPaise: 100_000,
    amount: 1000,
    currency: "INR" as const,
    status: paymentState === "pending" ? ("PENDING" as const) : ("PENDING_VERIFICATION" as const),
    rawStatus: paymentState,
    utr: paymentState === "review" ? "AB12CD34" : null,
    upiUri: uri,
    upiVpa: VPA,
    payeeName: PAYEE,
    gatewayStatus: paymentState === "pending" ? "AWAITING_PAYMENT" : "AWAITING_VERIFICATION",
    failureReason: null,
    clarificationRequestedAt: null,
    clarificationNote: null,
    cancelledAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    utrSubmittedAt: paymentState === "review" ? "2026-01-01T00:01:00.000Z" : null,
    confirmedAt: null,
    qrDataUrl: overrides.qr ?? null,
  };
  const payment = {
    id: attempt.paymentId,
    provider: "direct_upi",
    providerPaymentId: attempt.providerPaymentId,
    amount: 1000,
    amountPaise: 100_000,
    status: paymentState,
    logicalState: attempt.status,
    method: "UPI_INTENT",
    utr: attempt.utr,
    checkoutUrl: uri,
    scheduleId: attempt.scheduleId,
    scheduleLabel: "Full payment",
    paymentReference: attempt.paymentReference,
    gatewayStatus: attempt.gatewayStatus,
    failureReason: null,
    cancelledAt: null,
    clarificationRequestedAt: null,
    clarificationNote: null,
    utrSubmittedAt: attempt.utrSubmittedAt,
    createdAt: attempt.createdAt,
    confirmedAt: null,
    directUpi: attempt,
  };
  return renderToStaticMarkup(
    React.createElement(QuotePayment, {
      token: "44444444-4444-4444-4444-444444444444",
      quoteReference: "MMH-2026-000001",
      amount: 1000,
      paidAmount: 0,
      outstandingAmount: 1000,
      schedules: [
        {
          id: attempt.scheduleId,
          sequence: 1,
          label: "Full payment",
          amount: 1000,
          amountPaise: 100_000,
          status: "pending" as const,
          dueDate: null,
          enabledAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      initialPayment: payment,
      initialQrDataUrl: attempt.qrDataUrl,
      initialScheduleId: attempt.scheduleId,
      directUpiAvailable: overrides.directUpiAvailable ?? true,
      publicUpiVpa: VPA,
      publicUpiPayeeName: PAYEE,
      locale: "en" as const,
      phoneHref: null,
    }),
  );
}

test("regression 17: mobile UPI handoff and desktop QR fallback render the same server URI", () => {
  const qr = "data:image/png;base64,iVBORw0KGgo=";
  const html = renderCheckout({ qr });
  assert.ok(html.includes("Open UPI app &amp; pay") || html.includes("Open UPI app & pay"));
  assert.ok(html.includes("data-upi-handoff=\"generic-intent\""));
  assert.ok(html.includes("upi://pay?pa=merchant%40okaxis&amp;pn=Make%20My%20Home"));
  assert.ok(html.includes("tr=MMH-2026-000001-ABCDEF12"));
  assert.ok(html.includes("tn=Payment%20MMH-2026-000001"));
  assert.ok(html.includes("data:image/png;base64,iVBORw0KGgo="));
  assert.ok(html.includes("Copy UPI ID"));
  assert.ok(html.includes("Direct SBI UPI"));
  assert.ok(html.includes("MMH-2026-000001"));
  assert.ok(html.includes("MMH-2026-000001-ABCDEF12"));
  assert.ok(html.includes("₹1,000"));
  assert.ok(html.includes("Awaiting payment"));
  assert.ok(html.includes("Enter UPI reference (UTR / RRN)"));
  // No fake per-app buttons or app-specific schemes that pretend detection.
  for (const scheme of ["gpay://", "tez://", "phonepe://", "paytmmp://", "bhim://"]) {
    assert.equal(html.includes(scheme), false, `unexpected app scheme ${scheme}`);
  }
  assert.equal(html.includes("Google Pay installed"), false);
  // The page must not claim payment succeeded before bank verification.
  assert.equal(html.includes("Payment received"), false);
  assert.equal(html.includes("bank credit verified"), false);

  // Mobile without a pre-computed QR still gets the UPI Intent link and can request a QR.
  const mobile = renderCheckout({ qr: null });
  assert.ok(mobile.includes("Open UPI app &amp; pay") || mobile.includes("Open UPI app & pay"));
  assert.ok(mobile.includes("Show QR code"));

  // Before any attempt, checkout shows quotation reference, method, amount and Pay Now.
  const fresh = renderToStaticMarkup(
    React.createElement(QuotePayment, {
      token: "44444444-4444-4444-4444-444444444444",
      quoteReference: "MMH-2026-000001",
      amount: 1000,
      paidAmount: 0,
      outstandingAmount: 1000,
      schedules: [
        {
          id: "33333333-3333-3333-3333-333333333333",
          sequence: 1,
          label: "Full payment",
          amount: 1000,
          amountPaise: 100_000,
          status: "pending" as const,
          dueDate: null,
          enabledAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      initialPayment: null,
      initialQrDataUrl: null,
      initialScheduleId: "33333333-3333-3333-3333-333333333333",
      directUpiAvailable: true,
      publicUpiVpa: VPA,
      publicUpiPayeeName: PAYEE,
      locale: "en" as const,
      phoneHref: null,
    }),
  );
  assert.ok(fresh.includes("Pay Now"));
  assert.ok(fresh.includes("Direct SBI UPI"));
  assert.ok(fresh.includes("MMH-2026-000001"));
  assert.ok(fresh.includes("₹1,000"));
  assert.ok(fresh.includes("QR code"));
  assert.ok(fresh.includes("UPI ID"));
  assert.equal(fresh.includes("Payment received"), false);

  // After UTR submission the customer sees pending verification, never success.
  const review = renderCheckout({ payment: "review" });
  assert.ok(review.includes("Payment is awaiting bank verification"));
  assert.ok(review.includes("Quotation reference"));
  assert.ok(review.includes("MMH-2026-000001"));
  assert.ok(review.includes("AB12CD34"));
  assert.equal(review.includes("Payment received"), false);

  // When direct UPI is unavailable, the page offers no payment button at all.
  const unavailable = renderToStaticMarkup(
    React.createElement(QuotePayment, {
      token: "44444444-4444-4444-4444-444444444444",
      quoteReference: "MMH-2026-000001",
      amount: 1000,
      paidAmount: 0,
      outstandingAmount: 1000,
      schedules: [
        {
          id: "33333333-3333-3333-3333-333333333333",
          sequence: 1,
          label: "Full payment",
          amount: 1000,
          amountPaise: 100_000,
          status: "pending" as const,
          dueDate: null,
          enabledAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      initialPayment: null,
      initialQrDataUrl: null,
      initialScheduleId: "33333333-3333-3333-3333-333333333333",
      directUpiAvailable: false,
      publicUpiVpa: null,
      publicUpiPayeeName: null,
      locale: "en" as const,
      phoneHref: null,
    }),
  );
  assert.ok(unavailable.includes("Online payment is not available right now"));
  assert.equal(unavailable.includes("via UPI"), false);
});
