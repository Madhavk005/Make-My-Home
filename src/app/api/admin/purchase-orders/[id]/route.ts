import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import {
  deletePurchaseOrder,
  getPurchaseOrderDetail,
  updatePurchaseOrderStatus,
} from "@/lib/admin/procurement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "procurement:read", { bucket: "admin-procurement" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const detail = await getPurchaseOrderDetail(requireUuidParam(id, "Purchase order"));
    if (!detail) return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    return NextResponse.json({ purchaseOrder: detail });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "procurement:write", { bucket: "admin-procurement" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updatePurchaseOrderStatus(
        requireUuidParam(id, "Purchase order"),
        body.status,
        actorEmail(guard.context),
      ),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "procurement:write", { bucket: "admin-procurement" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    return NextResponse.json(
      await deletePurchaseOrder(requireUuidParam(id, "Purchase order"), actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
