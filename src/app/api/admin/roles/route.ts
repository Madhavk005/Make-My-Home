import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { listPermissionOptions, listRoles } from "@/lib/admin/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "roles:manage", { bucket: "admin-roles" });
  if (guard.response) return guard.response;
  try {
    const [roles, permissions] = await Promise.all([
      listRoles(),
      Promise.resolve(listPermissionOptions()),
    ]);
    return NextResponse.json({ roles, permissions });
  } catch (error) {
    return adminJsonError(error);
  }
}
