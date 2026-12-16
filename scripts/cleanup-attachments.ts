/**
 * Reconciles private local attachment storage with the database.
 *
 *   npm run attachments:cleanup                 # dry run (default)
 *   npm run attachments:cleanup -- --apply      # delete/restore files
 *   npm run attachments:cleanup -- --apply --min-age-minutes=120
 *
 * Safe to schedule periodically on the persistent-disk host:
 * - restores staged-delete files when their DB row is still present
 * - removes staged-delete leftovers whose DB row is gone
 * - removes unreferenced attachment files older than the grace period
 * - removes stale legacy staged-delete files
 * - never touches files newer than the grace period or unknown files
 */

import { config as loadDotenv } from "dotenv";
import { Pool } from "pg";
import { reconcileLocalAttachments } from "../src/lib/local-attachment-storage-core";

loadDotenv({ path: [".env.local", ".env"] });

function parseArgs(argv: string[]): { apply: boolean; minAgeMinutes: number } {
  let apply = false;
  let minAgeMinutes = 60;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") {
      apply = true;
      continue;
    }
    if (arg === "--dry-run") {
      apply = false;
      continue;
    }
    if (arg.startsWith("--min-age-minutes=")) {
      minAgeMinutes = Number(arg.slice("--min-age-minutes=".length));
      continue;
    }
    if (arg === "--min-age-minutes") {
      minAgeMinutes = Number(argv[index + 1]);
      index += 1;
      continue;
    }
  }
  if (!Number.isFinite(minAgeMinutes) || minAgeMinutes < 0) {
    throw new Error("--min-age-minutes must be a non-negative number.");
  }
  return { apply, minAgeMinutes };
}

async function main() {
  const { apply, minAgeMinutes } = parseArgs(process.argv.slice(2));
  const connectionString =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("Set DATABASE_MIGRATION_URL, DIRECT_URL, or DATABASE_URL before cleanup.");
  }

  const pool = new Pool({ connectionString, max: 1 });
  try {
    const referenced = await pool.query<{ storage_url: string }>(
      `SELECT DISTINCT storage_url
         FROM enquiry_attachments
        WHERE storage_url LIKE 'local:%'`,
    );
    const summary = await reconcileLocalAttachments({
      referencedStorageKeys: referenced.rows.map((row) => row.storage_url),
      minAgeMs: minAgeMinutes * 60_000,
      dryRun: !apply,
    });

    const mode = apply ? "APPLIED" : "DRY RUN (pass --apply to modify files)";
    console.log(`Attachment cleanup: ${mode}`);
    console.log(`  scanned:          ${summary.scanned}`);
    console.log(`  kept referenced:  ${summary.kept.length}`);
    console.log(`  restored staged:  ${summary.restored.length}`);
    console.log(`  removed orphans:  ${summary.removedOrphans.length}`);
    console.log(`  removed staged:   ${summary.removedStaged.length}`);
    console.log(`  skipped recent:   ${summary.skippedRecent.length}`);
    console.log(`  unknown files:    ${summary.unknown.length}`);
    if (summary.unknown.length > 0) {
      console.log(`  unknown names: ${summary.unknown.join(", ")}`);
    }
    if (summary.errors.length > 0) {
      console.error("  errors:");
      for (const error of summary.errors) console.error(`    - ${error}`);
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
