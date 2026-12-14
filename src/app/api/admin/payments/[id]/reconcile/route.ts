import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { reconcilePayment } from "@/lib/finance";
import { isReconciliationStatus } from "@/lib/finance-core";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("payments:verify");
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

  let body: { reconciliationStatus?: unknown; bankReference?: unknown; notes?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (!isReconciliationStatus(body.reconciliationStatus)) {
    return NextResponse.json(
      { error: "Reconciliation status must be 'unreconciled', 'matched', or 'discrepancy'." },
      { status: 400 },
    );
  }

  const { id } = await params;

  try {
    await reconcilePayment({
      paymentId: id,
      reconciliationStatus: body.reconciliationStatus,
      bankReference: typeof body.bankReference === "string" ? body.bankReference : null,
      notes: typeof body.notes === "string" ? body.notes : null,
      actorEmail: auth.context.session.user.email,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Payment reconciliation failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not reconcile payment." },
      { status: 400 },
    );
  }
}
