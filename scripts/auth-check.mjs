/**
 * Read-only production auth-schema probe.
 *
 * Usage (from the repo root, so pg resolves):
 *   read -rsp "Prod DATABASE_URL: " U; echo; DATABASE_URL="$U" node scripts/auth-check.mjs; unset U
 *
 * Runs SELECT-only catalog queries, prints a summary, and writes the full
 * findings to .auth-check-report.txt (no credentials are ever written).
 */

import { writeFileSync } from "node:fs";
import pg from "pg";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("Set DATABASE_URL (or pass it inline). Nothing was run.");
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(url);
} catch {
  console.error("DATABASE_URL is not a valid URL. Nothing was run.");
  process.exit(1);
}

const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname);
const pool = new pg.Pool({
  connectionString: url,
  max: 1,
  connectionTimeoutMillis: 15000,
  statement_timeout: 20000,
  // Supabase/Supavisor requires TLS; local dev does not.
  ssl: isLocal ? undefined : { rejectUnauthorized: false },
});

const out = [];
const log = (s = "") => {
  out.push(s);
  console.log(s);
};

const run = async (label, sql) => {
  log(`\n### ${label}`);
  try {
    const r = await pool.query(sql);
    if (!r.rows.length) {
      log("(no rows)");
      return [];
    }
    const cols = r.fields.map((f) => f.name);
    const widths = cols.map((c) =>
      Math.max(c.length, ...r.rows.map((row) => String(row[c] ?? "").length)),
    );
    log(cols.map((c, i) => c.padEnd(widths[i])).join(" | "));
    log(widths.map((w) => "-".repeat(w)).join("-+-"));
    for (const row of r.rows) {
      log(cols.map((c, i) => String(row[c] ?? "").padEnd(widths[i])).join(" | "));
    }
    return r.rows;
  } catch (e) {
    log(`ERROR: ${e.message}`);
    return null;
  }
};

// Never print credentials.
log(`Target: host=${parsed.hostname} port=${parsed.port || "5432"} db=${parsed.pathname.replace(/^\//, "")}`);

const identity = await run(
  "1. Identity",
  `SELECT current_database() AS database_name,
          current_schema() AS current_schema,
          current_setting('search_path') AS search_path`,
);

const migrationsTable = await run(
  "2. schema_migrations present?",
  `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS public_schema_migrations_exists,
          to_regclass('schema_migrations') IS NOT NULL AS any_search_path_schema_migrations_exists`,
);

const authTables = await run(
  "3. Auth tables and schemas",
  `SELECT table_schema, table_name
     FROM information_schema.tables
    WHERE table_type = 'BASE TABLE'
      AND lower(table_name) IN ('user','session','account','verification')
    ORDER BY table_schema, table_name`,
);

const history = await run(
  "4. Migration history",
  `SELECT filename, applied_at FROM schema_migrations ORDER BY filename`,
);

const has002 = await run(
  "5. Migration 002 recorded",
  `SELECT EXISTS (
     SELECT 1 FROM schema_migrations
      WHERE filename = '002_create_auth_tables.sql'
   ) AS auth_migration_recorded`,
);

const columns = await run(
  "6. Columns of auth tables",
  `SELECT table_schema, table_name, column_name, data_type
     FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('user','session','account','verification')
    ORDER BY table_name, ordinal_position`,
);

await pool.end();

log("\n### Verdict inputs");
log(`tables_found: ${authTables ? authTables.length : "query failed"}`);
log(`has_migrations_table: ${JSON.stringify(migrationsTable)}`);
if (history) log(`migrations_applied: ${history.length}, latest: ${history.at(-1)?.filename ?? "none"}`);
if (has002) log(`002_recorded: ${JSON.stringify(has002[0])}`);
if (columns) {
  const byTable = {};
  for (const row of columns) (byTable[row.table_name] ??= []).push(row.column_name);
  for (const [t, cols] of Object.entries(byTable)) {
    log(`${t}: ${cols.length} columns -> ${cols.join(", ")}`);
  }
}

writeFileSync(".auth-check-report.txt", out.join("\n") + "\n");
console.log("\nWrote .auth-check-report.txt");
