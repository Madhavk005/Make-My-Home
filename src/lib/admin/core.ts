/**
 * Shared Admin OS helpers. Pure functions only so they can be unit tested
 * without a database or Next.js runtime.
 */

export const ADMIN_PAGE_SIZE = 25;
export const ADMIN_MAX_PAGE_SIZE = 100;

export type AdminPagination = {
  page: number;
  pageSize: number;
  offset: number;
};

export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function parsePagination(
  input: { page?: string | null; pageSize?: string | null },
  defaults: { pageSize?: number } = {},
): AdminPagination {
  const rawPage = Number.parseInt(input.page ?? "1", 10);
  const rawSize = Number.parseInt(input.pageSize ?? "", 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.min(rawPage, 100000) : 1;
  const pageSize = Number.isFinite(rawSize) && rawSize > 0
    ? Math.min(rawSize, ADMIN_MAX_PAGE_SIZE)
    : Math.min(defaults.pageSize ?? ADMIN_PAGE_SIZE, ADMIN_MAX_PAGE_SIZE);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function normalizeSearch(value: string | null | undefined, max = 120): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function parseDateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const date = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === trimmed ? trimmed : null;
}

export function parseIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function isOneOf<T extends string>(
  value: unknown,
  options: readonly T[],
): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

export function requireString(
  value: unknown,
  options: { field: string; min?: number; max?: number; optional?: boolean },
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    if (options.optional) return { ok: true, value: null };
    return { ok: false, error: `${options.field} is required.` };
  }
  if (typeof value !== "string") {
    return { ok: false, error: `${options.field} must be text.` };
  }
  const trimmed = value.trim();
  if (!trimmed && !options.optional) {
    return { ok: false, error: `${options.field} is required.` };
  }
  if (!trimmed && options.optional) return { ok: true, value: null };
  const min = options.min ?? 1;
  const max = options.max ?? 2000;
  if (trimmed.length < min) {
    return { ok: false, error: `${options.field} must be at least ${min} characters.` };
  }
  if (trimmed.length > max) {
    return { ok: false, error: `${options.field} must be at most ${max} characters.` };
  }
  return { ok: true, value: trimmed };
}

export function requireInteger(
  value: unknown,
  options: { field: string; min?: number; max?: number; optional?: boolean },
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    if (options.optional) return { ok: true, value: null };
    return { ok: false, error: `${options.field} is required.` };
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed)) {
    return { ok: false, error: `${options.field} must be a whole number.` };
  }
  const min = options.min ?? Number.MIN_SAFE_INTEGER;
  const max = options.max ?? Number.MAX_SAFE_INTEGER;
  if (parsed < min || parsed > max) {
    return { ok: false, error: `${options.field} must be between ${min} and ${max}.` };
  }
  return { ok: true, value: parsed };
}

export function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, "").slice(0, 20);
}

export function isLikelyPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export function isLikelyEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 200;
}

export type DiscountCodeInput = {
  code: string;
  discountType: "percent" | "fixed";
  valueBps: number;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  usageLimit: number | null;
  validFrom: string | null;
  validUntil: string | null;
};

export function validateDiscountCode(
  input: DiscountCodeInput,
): { ok: true } | { ok: false; error: string } {
  if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(input.code)) {
    return {
      ok: false,
      error: "Code must be 3–40 characters using letters, numbers, hyphens or underscores.",
    };
  }
  if (input.discountType === "percent") {
    if (input.valueBps <= 0 || input.valueBps > 10000) {
      return { ok: false, error: "Percentage discount must be between 0.01% and 100%." };
    }
  } else if (input.valueBps <= 0) {
    return { ok: false, error: "Fixed discount must be greater than zero." };
  }
  if (input.minOrderPaise < 0) {
    return { ok: false, error: "Minimum order cannot be negative." };
  }
  if (input.validFrom && input.validUntil && input.validUntil < input.validFrom) {
    return { ok: false, error: "Valid-until date cannot be before valid-from date." };
  }
  if (input.usageLimit !== null && input.usageLimit < 1) {
    return { ok: false, error: "Usage limit must be at least 1." };
  }
  return { ok: true };
}

export type PurchaseOrderLineInput = {
  quantity: number;
  unitPricePaise: number;
  taxRateBps: number;
};

export type PurchaseOrderTotals = {
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  lines: Array<{ lineSubtotalPaise: number; lineTaxPaise: number; lineTotalPaise: number }>;
};

/**
 * Computes purchase-order line and order totals in integer paise.
 * Tax is applied per line after the line subtotal, matching quotation math.
 */
export function calculatePurchaseOrderTotals(
  items: PurchaseOrderLineInput[],
): PurchaseOrderTotals {
  const lines = items.map((item) => {
    const quantity = Math.max(0, item.quantity);
    const unitPricePaise = Math.max(0, Math.round(item.unitPricePaise));
    const taxRateBps = Math.min(10000, Math.max(0, Math.round(item.taxRateBps)));
    const lineSubtotalPaise = Math.round(quantity * unitPricePaise);
    const lineTaxPaise = Math.round((lineSubtotalPaise * taxRateBps) / 10000);
    return {
      lineSubtotalPaise,
      lineTaxPaise,
      lineTotalPaise: lineSubtotalPaise + lineTaxPaise,
    };
  });

  const subtotalPaise = lines.reduce((sum, line) => sum + line.lineSubtotalPaise, 0);
  const taxPaise = lines.reduce((sum, line) => sum + line.lineTaxPaise, 0);
  return {
    subtotalPaise,
    taxPaise,
    totalPaise: subtotalPaise + taxPaise,
    lines,
  };
}

export function percentLabel(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.00$/, "");
}
