import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveEffectivePermissions,
  resolvePublicSignUpSetting,
} from "../src/lib/rbac-core";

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

test("customer role does not grant admin permissions and self-signup is enabled by default", () => {
  const customer = resolveEffectivePermissions({
    dbRoles: ["customer"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  assert.equal(customer.isAdmin, false);
  assert.equal(customer.permissions.size, 0);

  assert.equal(resolvePublicSignUpSetting({}), true);
  assert.equal(resolvePublicSignUpSetting({ envValue: "false" }), false);
  assert.equal(resolvePublicSignUpSetting({ envValue: "true" }), true);
  assert.equal(
    resolvePublicSignUpSetting({ envValue: "false", dbOverride: true, dbUpdatedBy: "owner@example.com" }),
    true,
  );
  assert.equal(
    resolvePublicSignUpSetting({ envValue: "true", dbOverride: false, dbUpdatedBy: "owner@example.com" }),
    false,
  );
});