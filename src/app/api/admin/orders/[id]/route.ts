import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  loadAdminOrderDetail,
  OrderAdminError,
  updateOrderStatus,
} from "@/lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("orders:read");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-orders:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  const order = await loadAdminOrderDetail(id);
  if (!order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }
  return NextResponse.json({ order });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("orders:write");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-orders:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  let body: { toStatus?: unknown; note?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (typeof body.toStatus !== "string") {
    return NextResponse.json({ error: "Choose an order status." }, { status: 400 });
  }
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
    return NextResponse.json({ error: "Invalid note." }, { status: 400 });
  }

  try {
    const result = await updateOrderStatus({
      orderId: id,
      toStatus: body.toStatus,
      note: typeof body.note === "string" ? body.note.slice(0, 1000) : null,
      actorEmail: auth.context.session.user.email ?? "",
    });
    const order = await loadAdminOrderDetail(id);
    return NextResponse.json({ success: true, status: result.status, order });
  } catch (error) {
    if (error instanceof OrderAdminError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    console.error("Order status update failed:", error);
    return NextResponse.json({ error: "Could not update the order." }, { status: 500 });
  }
}
