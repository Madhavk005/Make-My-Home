import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, requireUuidParam } from "@/lib/admin/api";
import { DirectUpiError, loadDirectUpiHistory } from "@/lib/direct-upi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Returns direct-UPI payment evidence, credit record and audit history. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "payments:read", {
    bucket: "admin-direct-upi-history",
    limit: 120,
  });
  if (!guard.context) return guard.response;

  try {
    const { id } = await params;
    const paymentId = requireUuidParam(id, "Payment");
    const history = await loadDirectUpiHistory(paymentId);
    return NextResponse.json(history);
  } catch (error) {
    if (error instanceof DirectUpiError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    return adminJsonError(error);
  }
}
