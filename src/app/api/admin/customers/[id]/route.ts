import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import { addCustomerNote, getCustomerDetail, updateCustomer } from "@/lib/admin/customers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "customers:read", { bucket: "admin-customers" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const customerId = requireUuidParam(id, "Customer");
    const detail = await getCustomerDetail(customerId);
    if (!detail) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    return NextResponse.json(detail);
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "customers:write", { bucket: "admin-customers" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const customerId = requireUuidParam(id, "Customer");
    const body = await readJsonObject(request);
    if (typeof body.note === "string" || body.action === "add_note") {
      await addCustomerNote({
        customerId,
        note: typeof body.note === "string" ? body.note : "",
        actorEmail: actorEmail(guard.context),
      });
    } else {
      await updateCustomer(customerId, body, actorEmail(guard.context));
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return adminJsonError(error);
  }
}
