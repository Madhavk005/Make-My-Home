import { NextRequest, NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";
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
  }

  return handler.POST(request);
}
