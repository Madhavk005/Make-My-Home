import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  getQuotationDefaultSettings,
  getRegistrationSetting,
  updatePlatformSetting,
} from "@/lib/platform-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function loadSettings() {
  const [registration, quotationDefaults] = await Promise.all([
    getRegistrationSetting(),
    getQuotationDefaultSettings(),
  ]);
  return { registration, quotationDefaults };
}

export async function GET(request: Request) {
  const auth = await requireAdminPermissionApi("settings:manage");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-settings:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  return NextResponse.json(await loadSettings());
}

export async function PATCH(request: Request) {
  const auth = await requireAdminPermissionApi("settings:manage");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-settings:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: {
    allowPublicSignUp?: unknown;
    quotationDefaults?: {
      defaultGstPercent?: unknown;
      defaultValidityDays?: unknown;
      defaultTerms?: unknown;
    };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.allowPublicSignUp === undefined && body.quotationDefaults === undefined) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  if (
    body.allowPublicSignUp !== undefined &&
    typeof body.allowPublicSignUp !== "boolean"
  ) {
    return NextResponse.json(
      { error: "`allowPublicSignUp` must be true or false." },
      { status: 400 },
    );
  }

  let quotationDefaults:
    | { defaultGstPercent: number; defaultValidityDays: number; defaultTerms: string }
    | undefined;
  if (body.quotationDefaults !== undefined) {
    if (
      !body.quotationDefaults ||
      typeof body.quotationDefaults !== "object" ||
      Array.isArray(body.quotationDefaults)
    ) {
      return NextResponse.json({ error: "Invalid quotation defaults." }, { status: 400 });
    }
    const gst = Number(body.quotationDefaults.defaultGstPercent);
    const validity = Number(body.quotationDefaults.defaultValidityDays);
    const terms = body.quotationDefaults.defaultTerms;

    if (!Number.isFinite(gst) || gst < 0 || gst > 100) {
      return NextResponse.json(
        { error: "Default GST must be between 0 and 100 percent." },
        { status: 400 },
      );
    }
    if (!Number.isInteger(validity) || validity < 1 || validity > 365) {
      return NextResponse.json(
        { error: "Default validity must be between 1 and 365 days." },
        { status: 400 },
      );
    }
    if (typeof terms !== "string" || terms.trim().length < 2 || terms.length > 4000) {
      return NextResponse.json(
        { error: "Default terms must be between 2 and 4000 characters." },
        { status: 400 },
      );
    }
    quotationDefaults = {
      defaultGstPercent: Math.round(gst * 100) / 100,
      defaultValidityDays: validity,
      defaultTerms: terms.trim(),
    };
  }

  const actorEmail = auth.context.session.user.email ?? "";
  try {
    if (body.allowPublicSignUp !== undefined) {
      await updatePlatformSetting({
        key: "registration",
        value: { allowPublicSignUp: body.allowPublicSignUp },
        actorEmail,
      });
    }
    if (quotationDefaults) {
      await updatePlatformSetting({
        key: "quotation_defaults",
        value: quotationDefaults,
        actorEmail,
      });
    }
    return NextResponse.json({ success: true, ...(await loadSettings()) });
  } catch (error) {
    console.error("Settings update failed:", error);
    return NextResponse.json({ error: "Could not save settings." }, { status: 500 });
  }
}
