import { NextResponse } from "next/server";
import {
  adminApiAuthenticatedGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
} from "@/lib/admin/api";
import { isOneOf, isUuid } from "@/lib/admin/core";
import {
  DOCUMENT_ENTITY_TYPES,
  canAccessDocumentEntity,
  listDocuments,
  uploadDocument,
} from "@/lib/admin/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiAuthenticatedGuard(request, { bucket: "admin-documents" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const entityType = url.searchParams.get("entityType");
    const entityId = url.searchParams.get("entityId");
    if (
      !isOneOf(entityType, DOCUMENT_ENTITY_TYPES) ||
      !isUuid(entityId)
    ) {
      return NextResponse.json({ error: "Choose a valid document owner." }, { status: 400 });
    }
    if (!canAccessDocumentEntity(guard.context, entityType, "read")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const items = await listDocuments(entityType, entityId);
    return NextResponse.json({ items });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function POST(request: Request) {
  const guard = await adminApiAuthenticatedGuard(request, {
    bucket: "admin-documents",
    limit: 30,
  });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    if (
      DOCUMENT_ENTITY_TYPES.includes(body.entityType as (typeof DOCUMENT_ENTITY_TYPES)[number]) &&
      !canAccessDocumentEntity(guard.context, body.entityType, "write")
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await uploadDocument({
      entityType: body.entityType,
      entityId: body.entityId,
      documentType: body.documentType,
      title: body.title,
      notes: body.notes,
      file: body.file,
      actorEmail: actorEmail(guard.context),
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
