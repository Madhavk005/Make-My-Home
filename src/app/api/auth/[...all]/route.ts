import { NextRequest, NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";
import { isReservedAdminEmail } from "@/lib/auth-core";
import { isEmailDeliveryConfigured, isEmailVerificationRequired } from "@/lib/email";
import { isPublicSignUpEnabled } from "@/lib/platform-settings";

export const runtime = "nodejs";

const handler = toNextJsHandler(auth);

export const GET = handler.GET;

export async function POST(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (pathname.includes("/sign-up")) {
    const allowed = await isPublicSignUpEnabled();
    if (!allowed) {
      return NextResponse.json(
        {
          error: "Public registration is currently disabled. Please contact the shop.",
          code: "SIGN_UP_DISABLED",
        },
        { status: 403 },
      );
    }

    if (isEmailVerificationRequired() && !isEmailDeliveryConfigured()) {
      return NextResponse.json(
        { error: "Account verification email is not configured. Please contact the shop." },
        { status: 503 },
      );
    }

    const body = await request.clone().json().catch(() => null) as { email?: unknown } | null;
    const adminEmails = (process.env.ADMIN_EMAILS ?? "").split(",").map((email) => email.trim());
    if (
      isReservedAdminEmail(
        typeof body?.email === "string" ? body.email : null,
        adminEmails,
        process.env.MAIN_ADMIN_EMAIL,
      )
    ) {
      return NextResponse.json(
        { error: "This address must be provisioned by an administrator." },
        { status: 403 },
      );
    }
  }

  if (
    (pathname.includes("/request-password-reset") || pathname.includes("/send-verification-email")) &&
    !isEmailDeliveryConfigured()
  ) {
    return NextResponse.json(
      { error: "Account email delivery is not configured. Please contact the shop." },
      { status: 503 },
    );
  }

  return handler.POST(request);
}
