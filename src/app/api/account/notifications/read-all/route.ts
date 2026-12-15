import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { hasVerifiedEmail } from "@/lib/auth-core";
import { markAllNotificationsRead } from "@/lib/account";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`account-notif-all:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  if (!session?.user || !hasVerifiedEmail(session.user)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const updated = await markAllNotificationsRead({
    userId: session.user.id,
    email: session.user.email,
  });
  return NextResponse.json({ success: true, updated });
}
