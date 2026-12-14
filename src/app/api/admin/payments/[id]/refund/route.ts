import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { processPaymentRefund, RefundError } from "@/lib/finance";
import { rupeesToPaise } from "@/lib/payment-core";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("payments:refund");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: {
    amountRupees?: string | number;
    amountPaise?: number;
    reason?: string;
    bankReference?: string;
    gatewayRefundId?: string;
    notes?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const { id } = await params;

  try {
    const amountPaise =
      typeof body.amountPaise === "number"
        ? Math.round(body.amountPaise)
        : rupeesToPaise(body.amountRupees ?? 0);

    const result = await processPaymentRefund({
      paymentId: id,
      amountPaise,
      reason: String(body.reason ?? ""),
      bankReference: body.bankReference ?? null,
      gatewayRefundId: body.gatewayRefundId ?? null,
      notes: body.notes ?? null,
      actorEmail: auth.context.session.user.email,
    });

    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof RefundError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    if (error instanceof Error && error.message.includes("rupee")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Refund processing failed:", error);
    return NextResponse.json({ error: "Could not process refund." }, { status: 500 });
  }
}
