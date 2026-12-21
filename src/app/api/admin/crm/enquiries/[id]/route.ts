import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import {
  addEnquiryNote,
  addFollowup,
  getEnquiryCrmDetail,
  updateEnquiryCrm,
} from "@/lib/admin/crm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "enquiries:read", { bucket: "admin-crm" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const detail = await getEnquiryCrmDetail(requireUuidParam(id, "Enquiry"));
    if (!detail) return NextResponse.json({ error: "Enquiry not found." }, { status: 404 });
    return NextResponse.json(detail);
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "enquiries:write", { bucket: "admin-crm" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const enquiryId = requireUuidParam(id, "Enquiry");
    const body = await readJsonObject(request);
    const actor = actorEmail(guard.context);
    if (body.action === "add_note") {
      await addEnquiryNote({
        enquiryId,
        note: typeof body.note === "string" ? body.note : "",
        actorEmail: actor,
      });
    } else if (body.action === "add_followup") {
      await addFollowup({
        enquiryId,
        dueAt: typeof body.dueAt === "string" ? body.dueAt : "",
        channel: typeof body.channel === "string" ? body.channel : undefined,
        note: typeof body.note === "string" ? body.note : "",
        assignedTo: typeof body.assignedTo === "string" ? body.assignedTo : null,
        actorEmail: actor,
      });
    } else {
      await updateEnquiryCrm(enquiryId, body, actor);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return adminJsonError(error);
  }
}
