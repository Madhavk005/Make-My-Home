import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { createBranch, listBranches } from "@/lib/admin/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settings:manage", { bucket: "admin-settings" });
  if (guard.response) return guard.response;
  try {
    return NextResponse.json(await listBranches());
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function POST(request: Request) {
  const guard = await adminApiGuard(request, "settings:manage", { bucket: "admin-settings" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    return NextResponse.json(await createBranch(body, actorEmail(guard.context)), {
      status: 201,
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
