import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { updateRolePermissions } from "@/lib/admin/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "roles:manage", { bucket: "admin-roles" });
  if (guard.response) return guard.response;
  if (!guard.context.isSuperAdmin) {
    return NextResponse.json(
      { error: "Only a super admin can change role permissions." },
      { status: 403 },
    );
  }
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateRolePermissions({
        roleId: requireUuidParam(id, "Role"),
        permissions: body.permissions,
        actorEmail: actorEmail(guard.context),
      }),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
