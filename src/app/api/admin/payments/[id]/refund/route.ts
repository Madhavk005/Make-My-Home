import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import {
  processPaymentRefund,
  RefundError,
  rejectPaymentRefund,
  requestPaymentRefund,
} from "@/lib/finance";
import { rupeesToPaise } from "@/lib/payment-core";
import { isUuid } from "@/lib/quote-payments";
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
    action?: unknown;
    refundId?: unknown;
    amountRupees?: unknown;
    amountPaise?: unknown;
    reason?: unknown;
    bankReference?: unknown;
    gatewayRefundId?: unknown;
    notes?: unknown;
  };
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid JSON object." }, { status: 400 });
    }
    body = parsed as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const { id } = await params;

  try {
    const actorEmail = auth.context.session.user.email;
    if (body.action === "request") {
      if (
        (body.reason !== undefined && typeof body.reason !== "string") ||
        (body.amountPaise !== undefined &&
          (typeof body.amountPaise !== "number" || !Number.isSafeInteger(body.amountPaise))) ||
        (body.amountRupees !== undefined &&
          typeof body.amountRupees !== "string" && typeof body.amountRupees !== "number")
      ) {
        return NextResponse.json({ error: "Invalid refund amount or reason." }, { status: 400 });
      }
      const amountPaise =
        typeof body.amountPaise === "number"
          ? body.amountPaise
          : rupeesToPaise((body.amountRupees as string | number | undefined) ?? 0);
      const result = await requestPaymentRefund({
        paymentId: id,
        amountPaise,
        reason: typeof body.reason === "string" ? body.reason : "",
        actorEmail,
      });
      return NextResponse.json({ success: true, ...result, status: "requested" }, { status: 201 });
    }

    if (typeof body.refundId !== "string" || !isUuid(body.refundId)) {
      return NextResponse.json({ error: "A valid refund request ID is required." }, { status: 400 });
    }

    if (body.action === "process") {
      if (
        [body.bankReference, body.gatewayRefundId, body.notes].some(
          (value) => value !== undefined && value !== null && typeof value !== "string",
        )
      ) {
        return NextResponse.json({ error: "Refund evidence and notes must be text." }, { status: 400 });
      }
      const result = await processPaymentRefund({
        paymentId: id,
        refundId: body.refundId,
        bankReference: typeof body.bankReference === "string" ? body.bankReference : null,
        gatewayRefundId: typeof body.gatewayRefundId === "string" ? body.gatewayRefundId : null,
        notes: typeof body.notes === "string" ? body.notes : null,
        actorEmail,
      });
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === "reject") {
      if (typeof body.reason !== "string") {
        return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
      }
      await rejectPaymentRefund({
        paymentId: id,
        refundId: body.refundId,
        reason: body.reason,
        actorEmail,
      });
      return NextResponse.json({ success: true, status: "rejected" });
    }

    return NextResponse.json({ error: "Action must be request, process, or reject." }, { status: 400 });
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
