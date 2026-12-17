import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_PERMISSIONS,
  INTERNAL_ADMIN_ROLES,
  ROLE_LABELS,
  ROLE_PERMISSION_DEFAULTS,
  resolveEffectivePermissions,
} from "../src/lib/rbac-core";
import {
  calculatePurchaseOrderTotals,
  escapeLike,
  isLikelyEmail,
  isLikelyPhone,
  isUuid,
  normalizePhone,
  parseDateOnly,
  parsePagination,
  requireInteger,
  requireString,
  validateDiscountCode,
} from "../src/lib/admin/core";

test("every internal admin role has defaults and a display label", () => {
  for (const role of INTERNAL_ADMIN_ROLES) {
    assert.ok(ROLE_PERMISSION_DEFAULTS[role].length > 0, `${role} should have defaults`);
    assert.ok(ROLE_LABELS[role], `${role} should have a label`);
  }
  assert.equal(ROLE_LABELS.admin, "Business Admin");
  assert.equal(ROLE_LABELS.finance_manager, "Finance Admin");
});

test("admin OS roles follow least privilege", () => {
  const resolve = (dbRoles: string[]) =>
    resolveEffectivePermissions({
      dbRoles,
      dbPermissions: [],
      isEnvMainAdmin: false,
      isEnvAdmin: false,
    });

  const sales = resolve(["sales_executive"]);
  assert.equal(sales.permissions.has("enquiries:write"), true);
  assert.equal(sales.permissions.has("payments:verify"), false);
  assert.equal(sales.permissions.has("settings:manage"), false);
  assert.equal(sales.permissions.has("audit:view"), false);

  const procurement = resolve(["procurement_manager"]);
  assert.equal(procurement.permissions.has("procurement:write"), true);
  assert.equal(procurement.permissions.has("payments:refund"), false);
  assert.equal(procurement.permissions.has("users:manage"), false);

  const project = resolve(["project_manager"]);
  assert.equal(project.permissions.has("projects:write"), true);
  assert.equal(project.permissions.has("employees:write"), false);

  const support = resolve(["support_executive"]);
  assert.equal(support.permissions.has("support:write"), true);
  assert.equal(support.permissions.has("payments:read"), false);

  const content = resolve(["content_manager"]);
  assert.equal(content.permissions.has("services:write"), true);
  assert.equal(content.permissions.has("marketing:write"), false);

  const viewer = resolve(["viewer"]);
  assert.equal(viewer.permissions.has("dashboard:view"), true);
  for (const permission of viewer.permissions) {
    assert.equal(permission.endsWith(":write"), false, `viewer must not get ${permission}`);
    assert.notEqual(permission, "settings:manage");
    assert.notEqual(permission, "users:manage");
    assert.notEqual(permission, "roles:manage");
  }
});

test("super admin and env main admin receive every permission", () => {
  const superAdmin = resolveEffectivePermissions({
    dbRoles: ["super_admin"],
    dbPermissions: [],
    isEnvMainAdmin: false,
    isEnvAdmin: false,
  });
  assert.equal(superAdmin.isSuperAdmin, true);
  for (const permission of ALL_PERMISSIONS) {
    assert.equal(superAdmin.permissions.has(permission), true);
  }

  const envOwner = resolveEffectivePermissions({
    dbRoles: [],
    dbPermissions: [],
    isEnvMainAdmin: true,
    isEnvAdmin: false,
  });
  assert.equal(envOwner.isSuperAdmin, true);
  assert.equal(envOwner.permissions.size, ALL_PERMISSIONS.length);
});

test("pagination, identifier and date helpers reject hostile input", () => {
  assert.equal(isUuid("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.deepEqual(parsePagination({ page: "-4", pageSize: "9999" }), {
    page: 1,
    pageSize: 100,
    offset: 0,
  });
  assert.deepEqual(parsePagination({ page: "3", pageSize: "10" }), {
    page: 3,
    pageSize: 10,
    offset: 20,
  });
  assert.equal(parseDateOnly("2026-02-28"), "2026-02-28");
  assert.equal(parseDateOnly("2026-02-30"), null);
  assert.equal(parseDateOnly("17/12/2026"), null);
  assert.equal(escapeLike("100%_off\\now"), "100\\%\\_off\\\\now");
});

test("string, integer and contact validation helpers", () => {
  assert.deepEqual(requireString("  hello  ", { field: "Name", min: 2, max: 10 }), {
    ok: true,
    value: "hello",
  });
  assert.equal(requireString("", { field: "Name" }).ok, false);
  assert.equal(requireString("x", { field: "Name", min: 2 }).ok, false);
  assert.deepEqual(requireInteger("42", { field: "Count", min: 0, max: 100 }), {
    ok: true,
    value: 42,
  });
  assert.equal(requireInteger(1.5, { field: "Count" }).ok, false);
  assert.equal(requireInteger(101, { field: "Count", max: 100 }).ok, false);
  assert.equal(isLikelyEmail("owner@example.com"), true);
  assert.equal(isLikelyEmail("owner@example"), false);
  assert.equal(isLikelyPhone("+91 98765 43210"), true);
  assert.equal(isLikelyPhone("123"), false);
  assert.equal(normalizePhone("+91 (98765) 43210"), "+919876543210");
});

test("discount code validation enforces bounds and date windows", () => {
  const base = {
    code: "WELCOME10",
    discountType: "percent" as const,
    valueBps: 1000,
    maxDiscountPaise: 50000,
    minOrderPaise: 100000,
    usageLimit: 100,
    validFrom: "2026-01-01",
    validUntil: "2026-12-31",
  };
  assert.equal(validateDiscountCode(base).ok, true);
  assert.equal(validateDiscountCode({ ...base, code: "bad code" }).ok, false);
  assert.equal(validateDiscountCode({ ...base, valueBps: 0 }).ok, false);
  assert.equal(validateDiscountCode({ ...base, valueBps: 10001 }).ok, false);
  assert.equal(validateDiscountCode({ ...base, minOrderPaise: -1 }).ok, false);
  assert.equal(validateDiscountCode({ ...base, usageLimit: 0 }).ok, false);
  assert.equal(
    validateDiscountCode({ ...base, validFrom: "2026-12-31", validUntil: "2026-01-01" }).ok,
    false,
  );
  assert.equal(
    validateDiscountCode({
      ...base,
      discountType: "fixed",
      valueBps: 50000,
      maxDiscountPaise: null,
    }).ok,
    true,
  );
});

test("purchase order totals use integer paise and per-line tax rounding", () => {
  const totals = calculatePurchaseOrderTotals([
    { quantity: 2, unitPricePaise: 19999, taxRateBps: 1800 },
    { quantity: 1.5, unitPricePaise: 1000, taxRateBps: 500 },
  ]);
  assert.equal(totals.lines[0].lineSubtotalPaise, 39998);
  assert.equal(totals.lines[0].lineTaxPaise, 7200);
  assert.equal(totals.lines[1].lineSubtotalPaise, 1500);
  assert.equal(totals.lines[1].lineTaxPaise, 75);
  assert.equal(totals.subtotalPaise, 41498);
  assert.equal(totals.taxPaise, 7275);
  assert.equal(totals.totalPaise, 48773);

  const clamped = calculatePurchaseOrderTotals([
    { quantity: -3, unitPricePaise: 500, taxRateBps: 20000 },
  ]);
  assert.equal(clamped.subtotalPaise, 0);
  assert.equal(clamped.taxPaise, 0);
  assert.equal(clamped.totalPaise, 0);
});
