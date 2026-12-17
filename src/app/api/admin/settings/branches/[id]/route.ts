import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { deleteBranch, updateBranch } from "@/lib/admin/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "settings:manage", { bucket: "admin-settings" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateBranch(requireUuidParam(id, "Branch"), body, actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "settings:manage", { bucket: "admin-settings" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    return NextResponse.json(
      await deleteBranch(requireUuidParam(id, "Branch"), actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
