import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { DirectUpiError, rejectDirectUpiPayment } from "@/lib/direct-upi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "payments:verify", {
    bucket: "admin-direct-upi-reject",
    limit: 60,
  });
  if (!guard.context) return guard.response;

  try {
    const body = await readJsonObject(request);
    if (typeof body.reason !== "string" || !body.reason.trim()) {
      throw new DirectUpiError("A rejection reason is required.", "REJECTION_REASON_REQUIRED", 400);
    }
    const { id } = await params;
    const attempt = await rejectDirectUpiPayment({
      paymentId: id,
      actor: {
        email: guard.context.session.user.email ?? "",
        permissions: guard.context.permissions,
        isSuperAdmin: guard.context.isSuperAdmin,
      },
      reason: body.reason,
    });
    return NextResponse.json({ success: true, status: "failed", directUpi: attempt });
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
