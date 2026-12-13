import { NextResponse } from "next/server";
import { getAdminSession, isMainAdminEmail } from "@/lib/admin-auth";
import { pool } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isUuid } from "@/lib/quote-payments";
import {
  loadSchedulesForEnquiry,
  replaceSchedules,
  ScheduleError,
} from "@/lib/payment-schedules";
import { MAX_PAYMENT_SCHEDULES, type PaymentScheduleInput } from "@/lib/payment-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Milestone schedule for one approved quotation.
 *
 * Reading is available to any admin. Changing the split moves money and is
 * therefore reserved for the main administrator when MAIN_ADMIN_EMAIL is set.
 */

export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const enquiryId = new URL(request.url).searchParams.get("enquiryId") ?? "";
  if (!isUuid(enquiryId)) {
    return NextResponse.json({ error: "Invalid quotation." }, { status: 400 });
  }

  const enquiry = await pool.query(
    `SELECT quote_amount FROM enquiries WHERE id = $1 LIMIT 1`,
    [enquiryId],
  );
  if (enquiry.rowCount === 0) {
    return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
  }

  const quoteAmount = enquiry.rows[0].quote_amount === null
    ? null
    : Number(enquiry.rows[0].quote_amount);
  const quoteAmountPaise = quoteAmount === null ? 0 : Math.round(quoteAmount * 100);

  const [schedules, active] = await Promise.all([
    loadSchedulesForEnquiry(enquiryId),
    pool.query(
      `SELECT 1
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE o.enquiry_id = $1
          AND p.status IN ('pending', 'review', 'paid')
        LIMIT 1`,
      [enquiryId],
    ),
  ]);

  return NextResponse.json({
    quoteAmount,
    quoteAmountPaise,
    schedules,
    editable: !active.rowCount,
  });
}

export async function PUT(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const email = session.user.email ?? "";
  const mainAdmin = process.env.MAIN_ADMIN_EMAIL?.trim().toLowerCase();
  if (mainAdmin && !isMainAdminEmail(email)) {
    return NextResponse.json(
      { error: "Only the main administrator can change the payment schedule." },
      { status: 403 },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: { enquiryId?: unknown; schedules?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (typeof body.enquiryId !== "string" || !isUuid(body.enquiryId)) {
    return NextResponse.json({ error: "Invalid quotation." }, { status: 400 });
  }
  if (!Array.isArray(body.schedules) || body.schedules.length === 0) {
    return NextResponse.json({ error: "Add at least one milestone." }, { status: 400 });
  }
  if (body.schedules.length > MAX_PAYMENT_SCHEDULES) {
    return NextResponse.json(
      { error: `A quotation can have at most ${MAX_PAYMENT_SCHEDULES} milestones.` },
      { status: 400 },
    );
  }

  const schedules: PaymentScheduleInput[] = [];
  for (const item of body.schedules) {
    if (!item || typeof item !== "object") {
      return NextResponse.json({ error: "Invalid milestone." }, { status: 400 });
    }
    const candidate = item as { label?: unknown; amountPaise?: unknown; dueDate?: unknown };
    if (typeof candidate.label !== "string") {
      return NextResponse.json({ error: "Each milestone needs a label." }, { status: 400 });
    }
    if (
      typeof candidate.amountPaise !== "number" ||
      !Number.isInteger(candidate.amountPaise) ||
      candidate.amountPaise <= 0
    ) {
      return NextResponse.json({ error: "Each milestone needs a positive amount." }, { status: 400 });
    }
    if (candidate.dueDate !== undefined && candidate.dueDate !== null && typeof candidate.dueDate !== "string") {
      return NextResponse.json({ error: "Invalid due date." }, { status: 400 });
    }
    schedules.push({
      label: candidate.label,
      amountPaise: candidate.amountPaise,
      dueDate: typeof candidate.dueDate === "string" ? candidate.dueDate : null,
    });
  }

  try {
    const saved = await replaceSchedules({
      enquiryId: body.enquiryId,
      schedules,
      actorEmail: email,
    });
    return NextResponse.json({ schedules: saved });
  } catch (error) {
    if (error instanceof ScheduleError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.httpStatus });
    }
    console.error("Schedule update failed:", error);
    return NextResponse.json({ error: "Could not save the payment schedule." }, { status: 500 });
  }
}
