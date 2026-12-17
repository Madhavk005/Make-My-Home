import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { createDepartment, listDepartments } from "@/lib/admin/employees";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "employees:read", { bucket: "admin-employees" });
  if (guard.response) return guard.response;
  try {
    return NextResponse.json({ items: await listDepartments() });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function POST(request: Request) {
  const guard = await adminApiGuard(request, "employees:write", { bucket: "admin-employees" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    return NextResponse.json(await createDepartment(body, actorEmail(guard.context)), {
      status: 201,
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
