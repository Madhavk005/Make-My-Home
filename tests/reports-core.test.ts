import test from "node:test";
import assert from "node:assert/strict";
import {
  computeConversionRates,
  computeNetRevenuePaise,
  normalizeReportRange,
  paiseToCsvRupees,
  toCsv,
} from "../src/lib/reports-core";

test("normalizeReportRange defaults to the last 30 days", () => {
  const result = normalizeReportRange({}, { todayIso: "2026-12-15", defaultDays: 30 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.range.to, "2026-12-15");
  assert.equal(result.range.from, "2026-11-16");
});

test("normalizeReportRange accepts valid explicit ranges", () => {
  const result = normalizeReportRange({ from: "2026-01-01", to: "2026-01-31" });
  assert.deepEqual(result, { ok: true, range: { from: "2026-01-01", to: "2026-01-31" } });
});

test("normalizeReportRange rejects invalid dates and reversed ranges", () => {
  assert.equal(normalizeReportRange({ from: "2026-02-30" }, { todayIso: "2026-12-15" }).ok, false);
  assert.equal(normalizeReportRange({ to: "15-12-2026" }, { todayIso: "2026-12-15" }).ok, false);
  assert.equal(
    normalizeReportRange({ from: "2026-12-16", to: "2026-12-15" }).ok,
    false,
  );
});

test("computeNetRevenuePaise subtracts refunds without going negative on bad input", () => {
  assert.equal(computeNetRevenuePaise({ collectedPaise: 250_000, refundedPaise: 50_000 }), 200_000);
  assert.equal(computeNetRevenuePaise({ collectedPaise: -10, refundedPaise: 0 }), 0);
});

test("computeConversionRates returns one-decimal percentages without dividing by zero", () => {
  assert.deepEqual(
    computeConversionRates({ enquiries: 40, quoted: 30, approved: 18, paid: 9 }),
    { quotedRate: 75, approvedRate: 45, paidRate: 22.5, overallRate: 22.5 },
  );
  assert.deepEqual(
    computeConversionRates({ enquiries: 0, quoted: 0, approved: 0, paid: 0 }),
    { quotedRate: 0, approvedRate: 0, paidRate: 0, overallRate: 0 },
  );
  assert.deepEqual(
    computeConversionRates({ enquiries: 3, quoted: 2, approved: 1, paid: 1 }),
    { quotedRate: 66.7, approvedRate: 33.3, paidRate: 33.3, overallRate: 33.3 },
  );
});

test("paiseToCsvRupees renders two decimals", () => {
  assert.equal(paiseToCsvRupees(150_000), "1500.00");
  assert.equal(paiseToCsvRupees(5), "0.05");
});

test("toCsv escapes quotes, commas, newlines and formula-leading cells", () => {
  const csv = toCsv(
    ["Reference", "Note", "Amount"],
    [
      ["ENQ-1", 'Said "hello", then left\nline 2', 125_000],
      ["=CMD()", "+91 98765", -5],
      ["plain", null, undefined],
    ],
  );

  assert.equal(
    csv,
    [
      "Reference,Note,Amount",
      'ENQ-1,"Said ""hello"", then left\nline 2",125000',
      "'=CMD(),'+91 98765,-5",
      "plain,,",
    ].join("\r\n") + "\r\n",
  );
});
