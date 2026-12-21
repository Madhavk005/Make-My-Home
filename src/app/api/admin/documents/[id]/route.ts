import { NextResponse } from "next/server";
import {
  adminApiAuthenticatedGuard,
  adminJsonError,
  actorEmail,
  requireUuidParam,
} from "@/lib/admin/api";
import {
  canAccessDocumentEntity,
  deleteDocument,
  getDocumentMeta,
  readDocument,
} from "@/lib/admin/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiAuthenticatedGuard(request, { bucket: "admin-documents" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const documentId = requireUuidParam(id, "Document");
    const meta = await getDocumentMeta(documentId);
    if (!canAccessDocumentEntity(guard.context, meta.entityType, "read")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { document, bytes } = await readDocument(documentId);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Disposition": `inline; filename="${document.fileName.replace(/["\r\n]/g, "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiAuthenticatedGuard(request, { bucket: "admin-documents" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const documentId = requireUuidParam(id, "Document");
    const meta = await getDocumentMeta(documentId);
    if (!canAccessDocumentEntity(guard.context, meta.entityType, "write")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await deleteDocument(documentId, actorEmail(guard.context));
    return NextResponse.json(result);
  } catch (error) {
    return adminJsonError(error);
  }
}
