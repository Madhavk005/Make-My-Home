import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { completeFollowup } from "@/lib/admin/crm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "enquiries:write", { bucket: "admin-crm" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const body = await readJsonObject(request);
    const result = await completeFollowup({
      followupId: requireUuidParam(id, "Follow-up"),
      actorEmail: actorEmail(guard.context),
      outcome: typeof body.outcome === "string" ? body.outcome : null,
    });
    return NextResponse.json(result);
  } catch (error) {
    return adminJsonError(error);
  }
}
