import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { assignUserRole, removeUserRole } from "@/lib/admin/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "users:manage", { bucket: "admin-users" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await assignUserRole({
        userId: requireUuidParam(id, "User"),
        roleKey: body.roleKey,
        actorEmail: actorEmail(guard.context),
        actorIsSuperAdmin: guard.context.isSuperAdmin,
      }),
      { status: 201 },
    );
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "users:manage", { bucket: "admin-users" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    if (typeof body.roleKey !== "string") {
      return NextResponse.json({ error: "Role is required." }, { status: 400 });
    }
    return NextResponse.json(
      await removeUserRole({
        userId: requireUuidParam(id, "User"),
        roleKey: body.roleKey,
        actorEmail: actorEmail(guard.context),
        actorIsSuperAdmin: guard.context.isSuperAdmin,
      }),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
