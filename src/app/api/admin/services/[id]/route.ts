import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { updateService } from "@/lib/admin/catalogue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "services:write", { bucket: "admin-catalogue" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    return NextResponse.json(
      await updateService({ ...body, serviceId: id, actorEmail: actorEmail(guard.context) }),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
