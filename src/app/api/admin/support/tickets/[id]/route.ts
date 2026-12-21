import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { addTicketNote, getTicketDetail, updateTicket } from "@/lib/admin/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "support:read", { bucket: "admin-support" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const detail = await getTicketDetail(requireUuidParam(id, "Ticket"));
    if (!detail) return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
    return NextResponse.json(detail);
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "support:write", { bucket: "admin-support" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const ticketId = requireUuidParam(id, "Ticket");
    const body = await readJsonObject(request);
    const actor = actorEmail(guard.context);
    if (body.action === "add_note") {
      return NextResponse.json(
        await addTicketNote({
          ticketId,
          note: typeof body.note === "string" ? body.note : "",
          isInternal: body.isInternal !== false,
          actorEmail: actor,
        }),
        { status: 201 },
      );
    }
    return NextResponse.json(await updateTicket(ticketId, body, actor));
  } catch (error) {
    return adminJsonError(error);
  }
}
