import "server-only";

import type { PoolClient } from "pg";
import { pool } from "@/lib/db";

type AuditInput = {
  actorEmail: string;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  details?: Record<string, unknown> | null;
};

/**
 * Appends an administrative action to the append-only audit log. Accepts a
 * transaction client so the audit row commits or rolls back with the change.
 */
export async function writeAuditLog(
  input: AuditInput,
  client?: PoolClient,
): Promise<void> {
  const db = client ?? pool;
  await db.query(
    `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      input.actorEmail || null,
      input.action,
      input.entityType ?? null,
      input.entityId ?? null,
      JSON.stringify(input.details ?? {}),
    ],
  );
}

export type AuditLogRow = {
  id: string;
  actorEmail: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};

export async function listAuditLogs(input: {
  search?: string | null;
  action?: string | null;
  entityType?: string | null;
  from?: string | null;
  to?: string | null;
  page: number;
  pageSize: number;
  offset: number;
}): Promise<{ items: AuditLogRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (input.search) {
    params.push(`%${input.search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    const idx = params.length;
    conditions.push(
      `(COALESCE(actor_email, '') ILIKE $${idx} ESCAPE '\\'
        OR action ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(entity_type, '') ILIKE $${idx} ESCAPE '\\'
        OR COALESCE(entity_id::text, '') ILIKE $${idx} ESCAPE '\\')`,
    );
  }
  if (input.action) {
    params.push(input.action);
    conditions.push(`action = $${params.length}`);
  }
  if (input.entityType) {
    params.push(input.entityType);
    conditions.push(`entity_type = $${params.length}`);
  }
  if (input.from) {
    params.push(input.from);
    conditions.push(`created_at >= $${params.length}::date`);
  }
  if (input.to) {
    params.push(input.to);
    conditions.push(`created_at < $${params.length}::date + INTERVAL '1 day'`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const countParams = [...params];
  params.push(input.pageSize, input.offset);

  const [rows, count] = await Promise.all([
    pool.query<{
      id: string;
      actor_email: string | null;
      action: string;
      entity_type: string | null;
      entity_id: string | null;
      details: Record<string, unknown> | null;
      created_at: string | Date;
    }>(
      `SELECT id, actor_email, action, entity_type, entity_id, details, created_at
         FROM audit_logs
        ${where}
        ORDER BY created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    ),
    pool.query<{ total: string | number }>(
      `SELECT COUNT(*)::bigint AS total FROM audit_logs ${where}`,
      countParams,
    ),
  ]);

  return {
    total: Number(count.rows[0]?.total ?? 0),
    items: rows.rows.map((row) => ({
      id: row.id,
      actorEmail: row.actor_email,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      details: row.details,
      createdAt: new Date(row.created_at).toISOString(),
    })),
  };
}
