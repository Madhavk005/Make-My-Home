import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { deleteEmployee, updateEmployee } from "@/lib/admin/employees";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "employees:write", { bucket: "admin-employees" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateEmployee(requireUuidParam(id, "Employee"), body, actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "employees:write", { bucket: "admin-employees" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    return NextResponse.json(
      await deleteEmployee(requireUuidParam(id, "Employee"), actorEmail(guard.context)),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
