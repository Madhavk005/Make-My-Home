import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { deleteVendor, updateVendor } from "@/lib/admin/procurement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "procurement:write", { bucket: "admin-vendors" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateVendor(requireUuidParam(id, "Vendor"), body, actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "procurement:write", { bucket: "admin-vendors" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    return NextResponse.json(
      await deleteVendor(requireUuidParam(id, "Vendor"), actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
