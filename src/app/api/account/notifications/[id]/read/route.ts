import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { hasVerifiedEmail } from "@/lib/auth-core";
import { markNotificationRead } from "@/lib/account";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`account-notif:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  if (!session?.user || !hasVerifiedEmail(session.user)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Notification not found." }, { status: 404 });
  }

  const updated = await markNotificationRead({
    notificationId: id,
    userId: session.user.id,
    email: session.user.email,
  });
  if (!updated) {
    return NextResponse.json({ error: "Notification not found." }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
