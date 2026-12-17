import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { deleteVendorQuotation, updateVendorQuotationStatus } from "@/lib/admin/procurement";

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
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateVendorQuotationStatus(
        requireUuidParam(id, "Vendor quotation"),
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
      await deleteVendorQuotation(
        requireUuidParam(id, "Vendor quotation"),
        actorEmail(guard.context),
      ),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
