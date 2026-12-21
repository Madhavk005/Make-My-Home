import "server-only";

import { pool } from "@/lib/db";
import { hasPermission, type AdminAuthContext } from "@/lib/admin-auth";
import { AdminError } from "@/lib/admin/api";
import { writeAuditLog } from "@/lib/admin/audit";
import { validateAttachments } from "@/lib/enquiry-core";
import {
  removeLocalAttachment,
  storeLocalAttachment,
} from "@/lib/local-attachment-storage";

export const DOCUMENT_ENTITY_TYPES = ["customer", "project", "order"] as const;
export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

export const DOCUMENT_TYPES = [
  "kyc",
  "contract",
  "quotation",
  "invoice",
  "site_photo",
  "plan",
  "permit",
  "other",
] as const;

const ENTITY_TABLES: Record<DocumentEntityType, string> = {
  customer: "customers",
  project: "projects",
  order: "orders",
};

export type AdminDocumentRow = {
  id: string;
  entityType: DocumentEntityType;
  entityId: string;
  documentType: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  notes: string | null;
  uploadedBy: string | null;
  createdAt: string;
};

function mapDocument(row: Record<string, unknown>): AdminDocumentRow {
  return {
    id: String(row.id),
    entityType: String(row.entity_type) as DocumentEntityType,
    entityId: String(row.entity_id),
    documentType: String(row.document_type),
    title: String(row.title),
    fileName: String(row.file_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    notes: row.notes ? String(row.notes) : null,
    uploadedBy: row.uploaded_by ? String(row.uploaded_by) : null,
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

export async function listDocuments(
  entityType: DocumentEntityType,
  entityId: string,
): Promise<AdminDocumentRow[]> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, entity_type, entity_id, document_type, title, file_name,
            mime_type, size_bytes, notes, uploaded_by, created_at
       FROM admin_documents
      WHERE entity_type = $1 AND entity_id = $2
      ORDER BY created_at DESC`,
    [entityType, entityId],
  );
  return result.rows.map(mapDocument);
}

export async function uploadDocument(input: {
  entityType: unknown;
  entityId: unknown;
  documentType?: unknown;
  title: unknown;
  notes?: unknown;
  file: unknown;
  actorEmail: string;
}) {
  if (!DOCUMENT_ENTITY_TYPES.includes(input.entityType as DocumentEntityType)) {
    throw new AdminError("Invalid document entity type.", 400);
  }
  if (typeof input.entityId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.entityId)) {
    throw new AdminError("Invalid document owner.", 400);
  }
  const entityType = input.entityType as DocumentEntityType;
  const table = ENTITY_TABLES[entityType];
  const owner = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1 LIMIT 1`, [
    input.entityId,
  ]);
  if (!owner.rowCount) throw new AdminError("The selected record was not found.", 404);

  const title = typeof input.title === "string" ? input.title.trim().slice(0, 180) : "";
  if (title.length < 2) throw new AdminError("Document title is required.", 400);

  const documentType =
    typeof input.documentType === "string" &&
    DOCUMENT_TYPES.includes(input.documentType as (typeof DOCUMENT_TYPES)[number])
      ? input.documentType
      : "other";

  const validation = validateAttachments([input.file]);
  if (!validation.ok) throw new AdminError(validation.error, 400);
  const attachment = validation.attachments[0];

  const stored = await storeLocalAttachment(attachment);
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO admin_documents (
         entity_type, entity_id, document_type, title, file_name, mime_type,
         size_bytes, storage_key, notes, uploaded_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        entityType,
        input.entityId,
        documentType,
        title,
        attachment.fileName,
        attachment.mimeType,
        attachment.sizeBytes,
        stored.storageKey,
        typeof input.notes === "string" && input.notes.trim()
          ? input.notes.trim().slice(0, 2000)
          : null,
        input.actorEmail,
      ],
    );
    const id = inserted.rows[0].id;
    await writeAuditLog({
      actorEmail: input.actorEmail,
      action: "upload_document",
      entityType: `document:${entityType}`,
      entityId: input.entityId,
      details: { documentId: id, title, documentType },
    });
    return { id };
  } catch (error) {
    await removeLocalAttachment(stored.storageKey).catch(() => undefined);
    throw error;
  }
}

export async function getDocumentMeta(documentId: string): Promise<AdminDocumentRow> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, entity_type, entity_id, document_type, title, file_name,
            mime_type, size_bytes, notes, uploaded_by, created_at
       FROM admin_documents WHERE id = $1 LIMIT 1`,
    [documentId],
  );
  if (!result.rowCount) throw new AdminError("Document not found.", 404, "NOT_FOUND");
  return mapDocument(result.rows[0]);
}

const DOCUMENT_ENTITY_PERMISSIONS: Record<
  DocumentEntityType,
  { read: Parameters<typeof hasPermission>[1][]; write: Parameters<typeof hasPermission>[1][] }
> = {
  customer: { read: ["customers:read"], write: ["customers:write"] },
  project: { read: ["projects:read", "customers:read"], write: ["projects:write", "customers:write"] },
  order: { read: ["orders:read", "customers:read"], write: ["orders:write", "customers:write"] },
};

export function canAccessDocumentEntity(
  context: AdminAuthContext,
  entityType: unknown,
  mode: "read" | "write",
): boolean {
  if (!DOCUMENT_ENTITY_TYPES.includes(entityType as DocumentEntityType)) return false;
  const permissions = DOCUMENT_ENTITY_PERMISSIONS[entityType as DocumentEntityType][mode];
  return permissions.some((permission) => hasPermission(context, permission));
}

export async function readDocument(documentId: string) {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT * FROM admin_documents WHERE id = $1 LIMIT 1`,
    [documentId],
  );
  if (!result.rowCount) throw new AdminError("Document not found.", 404, "NOT_FOUND");
  const row = result.rows[0];
  const storageKey = row.storage_key ? String(row.storage_key) : null;
  if (!storageKey) throw new AdminError("Document file is unavailable.", 404, "FILE_MISSING");
  const { readLocalAttachment } = await import("@/lib/local-attachment-storage");
  const bytes = await readLocalAttachment(storageKey, String(row.mime_type));
  return {
    document: mapDocument(row),
    bytes,
  };
}

export async function deleteDocument(documentId: string, actorEmail: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{
      id: string;
      storage_key: string | null;
      title: string;
      entity_type: string;
      entity_id: string;
    }>(
      `SELECT id, storage_key, title, entity_type, entity_id
         FROM admin_documents WHERE id = $1 FOR UPDATE`,
      [documentId],
    );
    if (!found.rowCount) throw new AdminError("Document not found.", 404, "NOT_FOUND");
    const doc = found.rows[0];
    await client.query(`DELETE FROM admin_documents WHERE id = $1`, [documentId]);
    await writeAuditLog(
      {
        actorEmail,
        action: "delete_document",
        entityType: `document:${doc.entity_type}`,
        entityId: doc.entity_id,
        details: { documentId, title: doc.title },
      },
      client,
    );
    await client.query("COMMIT");
    if (doc.storage_key) {
      await removeLocalAttachment(doc.storage_key).catch(() => undefined);
    }
    return { id: documentId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
