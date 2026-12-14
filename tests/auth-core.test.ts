import test from "node:test";
import assert from "node:assert/strict";
import { hasVerifiedEmail } from "../src/lib/auth-core";

test("customer record access requires a verified, non-empty email", () => {
  assert.equal(hasVerifiedEmail({ email: "customer@example.com", emailVerified: true }), true);
  assert.equal(hasVerifiedEmail({ email: "customer@example.com", emailVerified: false }), false);
  assert.equal(hasVerifiedEmail({ email: " ", emailVerified: true }), false);
  assert.equal(hasVerifiedEmail(null), false);
});