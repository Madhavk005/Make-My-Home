import { NextResponse } from "next/server";
import { isMainAdminEmail, requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isUuid } from "@/lib/quote-payments";
import { ScheduleError, setScheduleEnabled } from "@/lib/payment-schedules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Opens or closes one construction stage for payment.
 *
 * A quotation's milestone split is a plan; only the stage the shop has actually
 * reached may be paid. This is the audited switch that makes that true. Moving
 * money is a main-administrator action when MAIN_ADMIN_EMAIL is configured.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminPermissionApi("payments:verify");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const email = auth.context.session.user.email ?? "";
  const mainAdmin = process.env.MAIN_ADMIN_EMAIL?.trim().toLowerCase();
  if (mainAdmin && !isMainAdminEmail(email)) {
    return NextResponse.json(
      { error: "Only the main administrator can open or close a payment stage." },
      { status: 403 },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Milestone not found." }, { status: 404 });
  }

  let body: { enquiryId?: unknown; enabled?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (typeof body.enquiryId !== "string" || !isUuid(body.enquiryId)) {
    return NextResponse.json({ error: "Invalid quotation." }, { status: 400 });
  }
  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "`enabled` must be true or false." }, { status: 400 });
  }

  try {
    const schedule = await setScheduleEnabled({
      scheduleId: id,
      enquiryId: body.enquiryId,
      enabled: body.enabled,
      actorEmail: email,
    });
    return NextResponse.json({ schedule });
  } catch (error) {
    if (error instanceof ScheduleError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    console.error("Schedule enable toggle failed:", error);
    return NextResponse.json({ error: "Could not update the payment stage." }, { status: 500 });
  }
}
