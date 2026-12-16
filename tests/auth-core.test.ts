import test from "node:test";
import assert from "node:assert/strict";
import {
  hasVerifiedEmail,
  isReservedAdminEmail,
  shouldRequireEmailVerification,
} from "../src/lib/auth-core";

test("customer record access requires a verified, non-empty email", () => {
  assert.equal(hasVerifiedEmail({ email: "customer@example.com", emailVerified: true }), true);
  assert.equal(hasVerifiedEmail({ email: "customer@example.com", emailVerified: false }), false);
  assert.equal(hasVerifiedEmail({ email: " ", emailVerified: true }), false);
  assert.equal(hasVerifiedEmail(null), false);
});

test("reserved admin emails are matched case-insensitively", () => {
  assert.equal(isReservedAdminEmail("OWNER@EXAMPLE.COM", ["owner@example.com"]), true);
  assert.equal(isReservedAdminEmail("main@example.com", [], "Main@example.com"), true);
  assert.equal(isReservedAdminEmail("customer@example.com", ["owner@example.com"]), false);
});

test("email verification is always required in production and in local when delivery is configured", () => {
  assert.equal(
    shouldRequireEmailVerification({ isProduction: true, emailDeliveryConfigured: false }),
    true,
  );
  assert.equal(
    shouldRequireEmailVerification({ isProduction: false, emailDeliveryConfigured: true }),
    true,
  );
  assert.equal(
    shouldRequireEmailVerification({ isProduction: false, emailDeliveryConfigured: false }),
    false,
  );
});