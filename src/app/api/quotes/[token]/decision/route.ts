import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { hasVerifiedEmail } from "@/lib/auth-core";
import { isQuoteToken } from "@/lib/quote-payments";
import { QuotationError, recordQuotationCustomerDecision } from "@/lib/quotations";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`quote-decision:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { token } = await params;
  if (!isQuoteToken(token)) {
    return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
  }

  let body: { decision?: unknown; note?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.decision !== "approved" && body.decision !== "rejected") {
    return NextResponse.json(
      { error: "Decision must be 'approved' or 'rejected'." },
      { status: 400 },
    );
  }

  if (body.note !== undefined && typeof body.note !== "string") {
    return NextResponse.json({ error: "Invalid note." }, { status: 400 });
  }

  const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  const verifiedUser = hasVerifiedEmail(session?.user) ? session!.user : null;

  try {
    const result = await recordQuotationCustomerDecision({
      token,
      decision: body.decision,
      note: typeof body.note === "string" ? body.note : null,
      userId: verifiedUser?.id ?? null,
      userEmail: verifiedUser?.email ?? null,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof QuotationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    console.error("Quotation decision failed:", error);
    return NextResponse.json({ error: "Could not record quotation decision." }, { status: 500 });
  }
}
