import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { getBusinessSettings, updateBusinessSetting } from "@/lib/admin/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settings:manage", { bucket: "admin-settings" });
  if (guard.response) return guard.response;
  try {
    return NextResponse.json(await getBusinessSettings());
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(request: Request) {
  const guard = await adminApiGuard(request, "settings:manage", { bucket: "admin-settings" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    const result = await updateBusinessSetting(body.key, body.value, actorEmail(guard.context));
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return adminJsonError(error);
  }
}
