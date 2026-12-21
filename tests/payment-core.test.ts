import test from "node:test";
import assert from "node:assert/strict";
import {
  effectiveQuoteAmountPaise,
  paiseToRupees,
  rupeesToPaise,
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

test("effectiveQuoteAmountPaise prefers the current quotation version total", () => {
  assert.equal(effectiveQuoteAmountPaise(150_000, 1200), 150_000);
  assert.equal(effectiveQuoteAmountPaise(null, 1200.5), 120_050);
  assert.equal(effectiveQuoteAmountPaise(null, null), 0);
});
