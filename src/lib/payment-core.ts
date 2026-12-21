/**
 * Pure payment helpers shared by the quote flow, direct SBI UPI and tests.
 *
 * This module deliberately has no `server-only` marker and no environment
 * access so it can be unit tested.
 */

export type LocalPaymentStatus = "pending" | "review" | "paid" | "failed" | "refunded";

/**
 * Milestone schedules.
 *
 * A quotation may be paid in one full amount or split into construction
 * milestones. The split is validated server-side; the sum must always equal the
 * approved quotation total, so a customer can never be asked to pay more or
 * less than what was approved.
 */

export type PaymentScheduleStatus = "pending" | "paid" | "overdue" | "waived";

export type PaymentScheduleInput = {
  label: string;
  amountPaise: number;
  dueDate?: string | null;
};

export const MAX_PAYMENT_SCHEDULES = 20;

export function sumPaise(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function slugifyMilestone(label: string, index: number): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug ? `${slug}-${index + 1}` : `milestone-${index + 1}`;
}

export type ScheduleValidation =
  | { ok: true; schedules: PaymentScheduleInput[] }
  | { ok: false; error: string };

/** True for a real `YYYY-MM-DD` calendar day (rejects 2026-02-31). */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Validates an admin-proposed split. Labels are trimmed and capped, amounts must
 * be positive integers, and the total must match the approved quotation exactly.
 */
export function validateScheduleSplit(
  totalPaise: number,
  input: PaymentScheduleInput[],
): ScheduleValidation {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    return { ok: false, error: "The quotation has no approved amount." };
  }
  if (input.length === 0) {
    return { ok: false, error: "Add at least one payment milestone." };
  }
  if (input.length > MAX_PAYMENT_SCHEDULES) {
    return {
      ok: false,
      error: `A quotation can have at most ${MAX_PAYMENT_SCHEDULES} milestones.`,
    };
  }

  const schedules: PaymentScheduleInput[] = [];
  for (const [index, item] of input.entries()) {
    const label = item.label.trim();
    if (label.length < 2 || label.length > 80) {
      return {
        ok: false,
        error: `Milestone ${index + 1} needs a label between 2 and 80 characters.`,
      };
    }
    if (!Number.isInteger(item.amountPaise) || item.amountPaise <= 0) {
      return {
        ok: false,
        error: `Milestone ${index + 1} needs a positive amount.`,
      };
    }
    const dueDate = item.dueDate?.trim() || null;
    if (dueDate && !isCalendarDate(dueDate)) {
      return { ok: false, error: `Milestone ${index + 1} has an invalid due date.` };
    }
    schedules.push({ label, amountPaise: item.amountPaise, dueDate });
  }

  const total = sumPaise(schedules.map((schedule) => schedule.amountPaise));
  if (total !== totalPaise) {
    return {
      ok: false,
      error: `Milestones add up to ${paiseToRupees(total)} but the quotation is ${paiseToRupees(totalPaise)}.`,
    };
  }

  return { ok: true, schedules };
}

export type ScheduleReplacement =
  | {
      ok: true;
      /** Milestones the admin still has to collect. */
      schedules: PaymentScheduleInput[];
      /** Money already reconciled before the split was saved. */
      advancePaise: number;
      /** totalPaise - advancePaise; the amount the new milestones must cover. */
      remainingPaise: number;
    }
  | { ok: false; error: string };

/**
 * Validates a replacement plan when part of the quotation has already been
 * reconciled.
 *
 * The schedule always describes the whole contract: a settled "advance" row for
 * money already received, plus milestones that add up to what is still payable.
 * That keeps `sum(schedules) = quotation total` true while making it impossible
 * to bill a customer twice for money the shop already has.
 */
export function validateScheduleReplacement(
  totalPaise: number,
  alreadyPaidPaise: number,
  input: PaymentScheduleInput[],
): ScheduleReplacement {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    return { ok: false, error: "The quotation has no approved amount." };
  }
  if (!Number.isInteger(alreadyPaidPaise) || alreadyPaidPaise < 0) {
    return { ok: false, error: "The reconciled amount is invalid." };
  }
  if (alreadyPaidPaise > totalPaise) {
    return {
      ok: false,
      error: "Money already received is more than the quotation total. Check the payment records.",
    };
  }

  const remainingPaise = totalPaise - alreadyPaidPaise;
  if (remainingPaise === 0) {
    return { ok: false, error: "This quotation is already fully paid." };
  }

  const validation = validateScheduleSplit(remainingPaise, input);
  if (!validation.ok) return validation;

  return {
    ok: true,
    schedules: validation.schedules,
    advancePaise: alreadyPaidPaise,
    remainingPaise,
  };
}

/** Money helpers. String-based so a quote amount never picks up float error. */
export function rupeesToPaise(value: string | number): number {
  const text = String(value).trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) {
    throw new Error("Amount must be a positive rupee value with at most two decimals.");
  }
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function paiseToRupees(paise: number): string {
  if (!Number.isInteger(paise) || paise < 0) {
    throw new Error("Paise must be a non-negative integer.");
  }
  return (paise / 100).toFixed(2);
}

export function effectiveQuoteAmountPaise(
  versionTotalPaise: number | string | null,
  legacyAmountRupees: number | string | null,
): number {
  if (versionTotalPaise !== null) return Number(versionTotalPaise);
  if (legacyAmountRupees === null) return 0;
  return Math.round(Number(legacyAmountRupees) * 100);
}
