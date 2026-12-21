import test from "node:test";
import assert from "node:assert/strict";
import { isVerifiedEnquiryOwner } from "../src/lib/enquiry-attachment-access-core";

const enquiry = { userId: "user-1", customerEmail: "customer@example.com" };

test("attachment access requires a verified owner identity", () => {
  assert.equal(
    isVerifiedEnquiryOwner(enquiry, {
      id: "user-1",
      email: "customer@example.com",
      emailVerified: true,
    }),
    true,
  );
  assert.equal(
    isVerifiedEnquiryOwner(enquiry, {
      id: "other-user",
      email: "CUSTOMER@example.com",
      emailVerified: true,
    }),
    false,
  );
  assert.equal(
    isVerifiedEnquiryOwner(enquiry, {
      id: "user-1",
      email: "customer@example.com",
      emailVerified: false,
    }),
    false,
  );
  assert.equal(
    isVerifiedEnquiryOwner(enquiry, {
      id: "other-user",
      email: "someone-else@example.com",
      emailVerified: true,
    }),
    false,
  );
});

test("verified email fallback is only used before an enquiry is linked to an account", () => {
  assert.equal(
    isVerifiedEnquiryOwner(
      { userId: null, customerEmail: "customer@example.com" },
      { id: "user-2", email: "CUSTOMER@example.com", emailVerified: true },
    ),
    true,
  );
  assert.equal(
    isVerifiedEnquiryOwner(
      { userId: "user-1", customerEmail: "customer@example.com" },
      { id: "user-2", email: "customer@example.com", emailVerified: true },
    ),
    false,
  );
});