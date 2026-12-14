import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PAYMENT_SCHEDULES,
  effectiveQuoteAmountPaise,
  slugifyMilestone,
  sumPaise,
  validateScheduleSplit,
} from "../src/lib/payment-core";

test("a full-payment schedule matches the quotation total", () => {
  const result = validateScheduleSplit(2_500_000, [
    { label: "Full quotation payment", amountPaise: 2_500_000 },
  ]);
  assert.equal(result.ok, true);
});

test("the current structured quotation total takes precedence over the legacy amount", () => {
  assert.equal(effectiveQuoteAmountPaise(2_500_000, 10_000), 2_500_000);
  assert.equal(effectiveQuoteAmountPaise(null, 10_000), 1_000_000);
  assert.equal(effectiveQuoteAmountPaise(null, null), 0);
});

test("milestones must add up to the approved quotation exactly", () => {
  const under = validateScheduleSplit(2_500_000, [
    { label: "Booking", amountPaise: 500_000 },
    { label: "Foundation", amountPaise: 1_000_000 },
  ]);
  assert.equal(under.ok, false);

  const over = validateScheduleSplit(2_500_000, [
    { label: "Booking", amountPaise: 1_500_000 },
    { label: "Foundation", amountPaise: 1_500_000 },
  ]);
  assert.equal(over.ok, false);

  const exact = validateScheduleSplit(2_500_000, [
    { label: "Booking", amountPaise: 500_000 },
    { label: "Foundation", amountPaise: 1_000_000 },
    { label: "Handover", amountPaise: 1_000_000 },
  ]);
  assert.equal(exact.ok, true);
});

test("milestone amounts must be positive integer paise", () => {
  for (const amount of [0, -1, 10.5]) {
    const result = validateScheduleSplit(1000, [{ label: "Booking", amountPaise: amount }]);
    assert.equal(result.ok, false);
  }
});

test("milestone labels and due dates are validated", () => {
  const shortLabel = validateScheduleSplit(1000, [{ label: "A", amountPaise: 1000 }]);
  assert.equal(shortLabel.ok, false);

  const badDate = validateScheduleSplit(1000, [
    { label: "Booking", amountPaise: 1000, dueDate: "31-12-2026" },
  ]);
  assert.equal(badDate.ok, false);

  const impossibleDate = validateScheduleSplit(1000, [
    { label: "Booking", amountPaise: 1000, dueDate: "2026-02-31" },
  ]);
  assert.equal(impossibleDate.ok, false);

  const goodDate = validateScheduleSplit(1000, [
    { label: "Booking", amountPaise: 1000, dueDate: "2026-12-31" },
  ]);
  assert.equal(goodDate.ok, true);
});

test("a quotation cannot exceed the milestone limit", () => {
  const schedules = Array.from({ length: MAX_PAYMENT_SCHEDULES + 1 }, (_, index) => ({
    label: `Milestone ${index + 1}`,
    amountPaise: 100,
  }));
  const result = validateScheduleSplit(100 * (MAX_PAYMENT_SCHEDULES + 1), schedules);
  assert.equal(result.ok, false);
});

test("slugifyMilestone produces stable unique keys", () => {
  assert.equal(slugifyMilestone("Booking Advance", 0), "booking-advance-1");
  assert.equal(slugifyMilestone("Foundation / Plinth", 1), "foundation-plinth-2");
  assert.equal(slugifyMilestone("!!!", 2), "milestone-3");
});

test("sumPaise keeps integer arithmetic", () => {
  assert.equal(sumPaise([100, 250, 5]), 355);
  assert.equal(sumPaise([]), 0);
});
