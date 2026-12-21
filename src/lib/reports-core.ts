/**
 * Pure helpers for business/financial reporting.
 * No `server-only` or DB access so they can be unit-tested directly.
 */

export type ReportRange = {
  from: string;
  to: string;
};

export type ReportRangeResult =
  | { ok: true; range: ReportRange }
  | { ok: false; error: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function shiftIsoDate(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/**
 * Validates `YYYY-MM-DD` date filters for reports.
 *
 * Missing `from`/`to` default to the last `defaultDays` days (inclusive of
 * today). Invalid dates or a reversed range are rejected rather than silently
 * producing a wrong financial report.
 */
export function normalizeReportRange(
  input: { from?: string | null; to?: string | null },
  options: { todayIso?: string; defaultDays?: number } = {},
): ReportRangeResult {
  const today = options.todayIso ?? new Date().toISOString().slice(0, 10);
  const defaultDays = Math.max(1, Math.round(options.defaultDays ?? 30));

  const rawFrom = input.from?.trim() || null;
  const rawTo = input.to?.trim() || null;

  const to = rawTo ?? today;
  if (!isValidIsoDate(to)) {
    return { ok: false, error: "`to` must be a valid date in YYYY-MM-DD format." };
  }

  const from = rawFrom ?? shiftIsoDate(to, -(defaultDays - 1));
  if (!isValidIsoDate(from)) {
    return { ok: false, error: "`from` must be a valid date in YYYY-MM-DD format." };
  }

  if (from > to) {
    return { ok: false, error: "`from` cannot be after `to`." };
  }

  return { ok: true, range: { from, to } };
}

/** Net collected money: confirmed receipts minus processed refunds. */
export function computeNetRevenuePaise(input: {
  collectedPaise: number;
  refundedPaise: number;
}): number {
  const collected = Math.max(0, Math.round(input.collectedPaise));
  const refunded = Math.max(0, Math.round(input.refundedPaise));
  return collected - refunded;
}

export type ConversionFunnelInput = {
  enquiries: number;
  quoted: number;
  approved: number;
  paid: number;
};

export type ConversionRates = {
  quotedRate: number;
  approvedRate: number;
  paidRate: number;
  overallRate: number;
};

function percentage(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.round((Math.max(0, part) / whole) * 1000) / 10;
}

/**
 * Funnel conversion percentages (one decimal place) relative to total
 * enquiries. Every count is sorted logically: enquiries ≥ quoted ≥ approved ≥ paid.
 */
export function computeConversionRates(funnel: ConversionFunnelInput): ConversionRates {
  const enquiries = Math.max(0, Math.round(funnel.enquiries));
  const quoted = Math.max(0, Math.round(funnel.quoted));
  const approved = Math.max(0, Math.round(funnel.approved));
  const paid = Math.max(0, Math.round(funnel.paid));

  return {
    quotedRate: percentage(quoted, enquiries),
    approvedRate: percentage(approved, enquiries),
    paidRate: percentage(paid, enquiries),
    overallRate: percentage(paid, enquiries),
  };
}

/** Formats integer paise as a two-decimal rupee string for CSV export. */
export function paiseToCsvRupees(paise: number): string {
  if (!Number.isFinite(paise)) return "0.00";
  return (Math.round(paise) / 100).toFixed(2);
}

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  let text = value;
  // Neutralize spreadsheet formula injection without changing ordinary values.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Escapes rows as RFC-4180 CSV with a header line. */
export function toCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
