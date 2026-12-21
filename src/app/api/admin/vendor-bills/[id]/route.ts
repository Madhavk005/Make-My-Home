import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { recordVendorPayment, updateVendorBillStatus } from "@/lib/admin/procurement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "procurement:write", { bucket: "admin-procurement" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const billId = requireUuidParam(id, "Bill");
    const body = await readJsonObject(request);
    if (body.action === "record_payment") {
      return NextResponse.json(
        await recordVendorPayment({
          billId,
          amountPaise: body.amountPaise,
          method: body.method,
          reference: body.reference,
          notes: body.notes,
          actorEmail: actorEmail(guard.context),
        }),
      );
    }
    return NextResponse.json(
      await updateVendorBillStatus(billId, body.status, actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
