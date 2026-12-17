import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { deleteDiscountCode, updateDiscountCode } from "@/lib/admin/marketing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "marketing:write", { bucket: "admin-marketing" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateDiscountCode(
        requireUuidParam(id, "Discount code"),
        body,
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
  const guard = await adminApiGuard(request, "marketing:write", { bucket: "admin-marketing" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    return NextResponse.json(
      await deleteDiscountCode(requireUuidParam(id, "Discount code"), actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
