import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { config as loadDotenv } from "dotenv";

loadDotenv({ path: [".env.local", ".env"] });

const hasDatabase = Boolean(
  process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim(),
);

test(
  "bank accounts, settlement mapping and reconciliation database regressions",
  { skip: hasDatabase ? false : "DATABASE_URL is not configured" },
  () => {
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--conditions=react-server",
        "--test",
        "tests/support/finance-settlements.test.ts",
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
    assert.equal(result.status, 0, `Finance settlement regressions failed (status ${String(result.status)}).`);
  },
);
