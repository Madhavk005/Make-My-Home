/**
 * Pure itemized quotation calculation, GST/discount math, and eligibility helpers.
 * No `server-only` or DB access so this module can be unit-tested directly.
 */

export type QuotationItemType = "service" | "material" | "labour" | "other";

export type QuotationStatus =
  | "draft"
  | "sent"
  | "viewed"
  | "approved"
  | "rejected"
  | "expired";

export type QuotationItemInput = {
  itemType?: QuotationItemType;
  description: string;
  quantity: number;
  unit?: string;
  unitPricePaise: number;
  taxRateBps?: number; // e.g. 1800 = 18.00% GST
};

export type ComputedQuotationItem = {
  sortOrder: number;
  itemType: QuotationItemType;
  description: string;
  quantity: number;
  unit: string;
  unitPricePaise: number;
  taxRateBps: number;
  lineSubtotalPaise: number;
  lineTaxPaise: number;
  lineTotalPaise: number;
};

export type QuotationCalculationResult =
  | {
      ok: true;
      items: ComputedQuotationItem[];
      subtotalPaise: number;
      taxPaise: number;
      discountPaise: number;
      additionalChargesPaise: number;
      totalPaise: number;
    }
  | { ok: false; error: string };

export const MAX_QUOTATION_ITEMS = 100;

export function calculateQuotationTotals(input: {
  items: QuotationItemInput[];
  discountPaise?: number;
  additionalChargesPaise?: number;
}): QuotationCalculationResult {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { ok: false, error: "Add at least one quotation line item." };
  }
  if (input.items.length > MAX_QUOTATION_ITEMS) {
    return {
      ok: false,
      error: `A quotation can have at most ${MAX_QUOTATION_ITEMS} items.`,
    };
  }

  const discountPaise = Math.round(Number(input.discountPaise ?? 0));
  const additionalChargesPaise = Math.round(Number(input.additionalChargesPaise ?? 0));

  if (!Number.isInteger(discountPaise) || discountPaise < 0) {
    return { ok: false, error: "Discount cannot be negative." };
  }
  if (!Number.isInteger(additionalChargesPaise) || additionalChargesPaise < 0) {
    return { ok: false, error: "Additional charges cannot be negative." };
  }

  const computedItems: ComputedQuotationItem[] = [];
  let subtotalPaise = 0;
  let taxPaise = 0;

  for (const [index, raw] of input.items.entries()) {
    const description = String(raw.description ?? "").trim();
    if (description.length < 2 || description.length > 500) {
      return {
        ok: false,
        error: `Line item ${index + 1} needs a description between 2 and 500 characters.`,
      };
    }

    const quantity = Number(raw.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      return {
        ok: false,
        error: `Line item ${index + 1} needs a positive quantity.`,
      };
    }

    const unitPricePaise = Math.round(Number(raw.unitPricePaise));
    if (!Number.isInteger(unitPricePaise) || unitPricePaise < 0) {
      return {
        ok: false,
        error: `Line item ${index + 1} needs a non-negative unit price.`,
      };
    }

    const taxRateBps = Math.round(Number(raw.taxRateBps ?? 0));
    if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) {
      return {
        ok: false,
        error: `Line item ${index + 1} GST rate must be between 0% and 100%.`,
      };
    }

    const itemType: QuotationItemType =
      raw.itemType === "material" ||
      raw.itemType === "labour" ||
      raw.itemType === "other"
        ? raw.itemType
        : "service";

    const unit = String(raw.unit ?? "unit").trim().slice(0, 40) || "unit";
    const lineSubtotalPaise = Math.round(quantity * unitPricePaise);
    const lineTaxPaise = Math.round((lineSubtotalPaise * taxRateBps) / 10000);
    const lineTotalPaise = lineSubtotalPaise + lineTaxPaise;

    subtotalPaise += lineSubtotalPaise;
    taxPaise += lineTaxPaise;

    computedItems.push({
      sortOrder: index + 1,
      itemType,
      description,
      quantity,
      unit,
      unitPricePaise,
      taxRateBps,
      lineSubtotalPaise,
      lineTaxPaise,
      lineTotalPaise,
    });
  }

  const grossTotal = subtotalPaise + taxPaise + additionalChargesPaise;
  if (discountPaise >= grossTotal) {
    return {
      ok: false,
      error: "Discount must be less than the quotation gross total.",
    };
  }

  const totalPaise = grossTotal - discountPaise;
  if (totalPaise <= 0) {
    return { ok: false, error: "Final payable quotation amount must be positive." };
  }

  return {
    ok: true,
    items: computedItems,
    subtotalPaise,
    taxPaise,
    discountPaise,
    additionalChargesPaise,
    totalPaise,
  };
}

/**
 * Checks whether a `YYYY-MM-DD` quotation validity date is strictly in the past.
 */
export function isQuotationExpired(
  validUntil: string | null | undefined,
  todayIso?: string,
): boolean {
  if (!validUntil) return false;
  const normalized = validUntil.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return false;
  const today = todayIso ?? new Date().toISOString().slice(0, 10);
  return normalized < today;
}

export function isQuotationCheckoutEligible(input: {
  hasStructuredQuotation: boolean;
  quotationStatus?: QuotationStatus | string | null;
  customerDecision?: string | null;
  validUntil?: string | null;
  legacyQuoteApprovedAt?: string | null;
  legacyEnquiryStatus?: string | null;
  todayIso?: string;
}): { eligible: boolean; reason?: string } {
  if (isQuotationExpired(input.validUntil, input.todayIso)) {
    return {
      eligible: false,
      reason: "This quotation has expired. Please request a revised quotation.",
    };
  }

  if (input.hasStructuredQuotation) {
    if (input.quotationStatus === "rejected" || input.customerDecision === "rejected") {
      return {
        eligible: false,
        reason: "This quotation was rejected and cannot proceed to checkout.",
      };
    }
    if (input.quotationStatus === "expired") {
      return {
        eligible: false,
        reason: "This quotation has expired. Please request a revised quotation.",
      };
    }
    if (input.quotationStatus !== "approved" && input.customerDecision !== "approved") {
      return {
        eligible: false,
        reason: "Please review and approve this quotation before proceeding to payment.",
      };
    }
    return { eligible: true };
  }

  // Backward compatibility for pre-Phase-3 legacy quoted enquiries
  if (input.legacyQuoteApprovedAt && input.legacyEnquiryStatus === "quoted") {
    return { eligible: true };
  }

  if (input.legacyEnquiryStatus === "converted") {
    return { eligible: true };
  }

  return {
    eligible: false,
    reason: "This quotation is not approved for checkout yet.",
  };
}
