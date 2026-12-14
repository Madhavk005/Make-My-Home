import test from "node:test";
import assert from "node:assert/strict";
import { resolveEffectivePermissions } from "../src/lib/rbac-core";

test("finance managers receive finance permissions while content managers do not", () => {
  const finance = resolveEffectivePermissions({
    dbRoles: ["finance_manager"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  assert.equal(finance.permissions.has("payments:read"), true);
  assert.equal(finance.permissions.has("payments:verify"), true);
  assert.equal(finance.permissions.has("payments:refund"), true);

  const content = resolveEffectivePermissions({
    dbRoles: ["content_manager"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  assert.equal(content.permissions.has("payments:read"), false);
  assert.equal(content.permissions.has("payments:verify"), false);
  assert.equal(content.permissions.has("payments:refund"), false);
});