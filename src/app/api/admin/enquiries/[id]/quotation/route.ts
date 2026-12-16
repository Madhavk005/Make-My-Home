import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { rupeesToPaise } from "@/lib/payment-core";
import type { QuotationItemInput } from "@/lib/quotation-core";
import {
  createOrReviseQuotation,
  getQuotationByEnquiryId,
  QuotationError,
} from "@/lib/quotations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("quotations:read");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-qtn:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  const quotation = await getQuotationByEnquiryId(id);
  return NextResponse.json({ quotation });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("quotations:write");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-qtn:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  let body: {
    items?: Array<{
      itemType?: "service" | "material" | "labour" | "other";
      description?: string;
      quantity?: number;
      unit?: string;
      unitPrice?: string | number;
      unitPricePaise?: number;
      taxRatePercent?: number;
      taxRateBps?: number;
    }>;
    discountRupees?: string | number;
    discountPaise?: number;
    additionalChargesRupees?: string | number;
    additionalChargesPaise?: number;
    customerMessage?: string;
    termsAndConditions?: string;
    paymentTerms?: string;
    validUntil?: string;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    const items: QuotationItemInput[] = (body.items ?? []).map((item) => {
      const unitPricePaise =
        typeof item.unitPricePaise === "number"
          ? Math.round(item.unitPricePaise)
          : item.unitPrice !== undefined && Number(item.unitPrice) === 0
            ? 0
            : rupeesToPaise(item.unitPrice ?? 0);

      const taxRateBps =
        typeof item.taxRateBps === "number"
          ? Math.round(item.taxRateBps)
          : Math.round(Number(item.taxRatePercent ?? 0) * 100);

      return {
        itemType: item.itemType,
        description: String(item.description ?? ""),
        quantity: Number(item.quantity ?? 1),
        unit: item.unit,
        unitPricePaise,
        taxRateBps,
      };
    });

    const discountPaise =
      typeof body.discountPaise === "number"
        ? Math.round(body.discountPaise)
        : body.discountRupees !== undefined && Number(body.discountRupees) > 0
          ? rupeesToPaise(body.discountRupees)
          : 0;

    const additionalChargesPaise =
      typeof body.additionalChargesPaise === "number"
        ? Math.round(body.additionalChargesPaise)
        : body.additionalChargesRupees !== undefined && Number(body.additionalChargesRupees) > 0
          ? rupeesToPaise(body.additionalChargesRupees)
          : 0;

    const quotation = await createOrReviseQuotation({
      enquiryId: id,
      items,
      discountPaise,
      additionalChargesPaise,
      customerMessage: body.customerMessage ?? null,
      termsAndConditions: body.termsAndConditions ?? null,
      paymentTerms: body.paymentTerms ?? null,
      validUntil: body.validUntil ?? null,
      actorEmail: auth.context.session.user.email,
    });

    return NextResponse.json({ quotation }, { status: 201 });
  } catch (error) {
    if (error instanceof QuotationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    if (error instanceof Error && error.message.includes("rupee")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Failed to save quotation:", error);
    return NextResponse.json({ error: "Could not save quotation." }, { status: 500 });
  }
}
