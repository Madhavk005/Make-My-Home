import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { config as loadDotenv } from "dotenv";

loadDotenv({ path: [".env.local", ".env"] });

const hasDatabase = Boolean(
  process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim(),
);

/**
 * The database regressions import server-only finance modules, so they run in a
 * child process with the `react-server` export condition. The child builds its
 * own throwaway schema and applies every migration there; the developer's
 * application database is never modified.
 */
test(
  "financial integrity database regressions",
  { skip: hasDatabase ? false : "DATABASE_URL is not configured" },
  () => {
    // The outer test is already running inside `node --test`; that context makes
    // a nested runner skip its files. Start the child as an ordinary test run.
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--conditions=react-server",
        "--test",
        "tests/support/financial-integrity.test.ts",
      ],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: childEnv,
        timeout: 180_000,
      },
    );

    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);

    assert.equal(
      result.status,
      0,
      `Financial integrity regressions failed (status ${String(result.status)}).`,
    );
  },
);
