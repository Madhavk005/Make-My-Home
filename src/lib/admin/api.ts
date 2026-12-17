import "server-only";

import { NextResponse } from "next/server";
import {
  getAdminAuthContext,
  requireAdminPermissionApi,
  type AdminAuthContext,
} from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import type { PermissionKey } from "@/lib/rbac-core";

export class AdminError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number = 400,
    readonly code: string = "BAD_REQUEST",
  ) {
    super(message);
    this.name = "AdminError";
  }
}

export function adminJsonError(error: unknown): NextResponse {
  if (error instanceof AdminError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.httpStatus },
    );
  }
  console.error("Admin API error:", error);
  return NextResponse.json(
    { error: "Something went wrong. Please try again." },
    { status: 500 },
  );
}

export function assertSameOrigin(request: Request): NextResponse | null {
  if (!["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) return null;
  const origin = request.headers.get("origin");
  if (!origin) return null; // Native/server-to-server calls carry auth cookies only by explicit choice.
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    if (originUrl.host !== requestUrl.host) {
      return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  return null;
}

async function finishAdminApiGuard(
  request: Request,
  auth:
    | { context: AdminAuthContext; status: 200 }
    | { context: null; status: 401 | 403 },
  options: { limit?: number; windowMs?: number; bucket?: string },
): Promise<
  | { context: AdminAuthContext; response: null }
  | { context: null; response: NextResponse }
> {
  if (!auth.context) {
    return {
      context: null,
      response: NextResponse.json(
        { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
        { status: auth.status },
      ),
    };
  }

  const email = auth.context.session.user.email ?? "unknown";
  const ip = getClientIp(request);
  const bucket = options.bucket ?? "admin";
  const allowed = checkRateLimit(
    `${bucket}:${email}:${ip}`,
    options.limit ?? 120,
    options.windowMs ?? 60_000,
  );
  if (!allowed) {
    return {
      context: null,
      response: NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429 },
      ),
    };
  }

  return { context: auth.context, response: null };
}

export async function adminApiGuard(
  request: Request,
  permission: PermissionKey,
  options: { limit?: number; windowMs?: number; bucket?: string } = {},
): Promise<
  | { context: AdminAuthContext; response: null }
  | { context: null; response: NextResponse }
> {
  const originError = assertSameOrigin(request);
  if (originError) return { context: null, response: originError };
  const auth = await requireAdminPermissionApi(permission);
  return finishAdminApiGuard(request, auth, options);
}

/**
 * Same protection as adminApiGuard (same-origin + admin session + rate limit)
 * without a fixed permission. Use only when the route checks a granular
 * permission itself, for example document routes where the required
 * permission depends on the entity type.
 */
export async function adminApiAuthenticatedGuard(
  request: Request,
  options: { limit?: number; windowMs?: number; bucket?: string } = {},
): Promise<
  | { context: AdminAuthContext; response: null }
  | { context: null; response: NextResponse }
> {
  const originError = assertSameOrigin(request);
  if (originError) return { context: null, response: originError };
  const auth = await getAdminAuthContext();
  return finishAdminApiGuard(
    request,
    auth.context
      ? { context: auth.context, status: 200 }
      : { context: null, status: auth.status === 401 ? 401 : 403 },
    options,
  );
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AdminError("Invalid JSON payload.", 400, "INVALID_JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AdminError("Request body must be a JSON object.", 400, "INVALID_BODY");
  }
  return body as Record<string, unknown>;
}

export function actorEmail(context: AdminAuthContext): string {
  return context.session.user.email ?? "";
}

export function requireUuidParam(value: string, entity = "Record"): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new AdminError(`${entity} not found.`, 404, "NOT_FOUND");
  }
  return value;
}
