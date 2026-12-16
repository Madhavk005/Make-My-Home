import test from "node:test";
import assert from "node:assert/strict";
import {
  validateReconciliation,
  validateRefundApproval,
  validateRefundRejection,
} from "../src/lib/finance-core";

test("refund processing requires a different operator and independent evidence", () => {
  assert.equal(
    validateRefundApproval({
      requestedBy: "finance@example.com",
      approverEmail: "finance@example.com",
      bankReference: "UTR-123",
    }).ok,
    false,
  );
  assert.equal(
    validateRefundApproval({
      requestedBy: "finance@example.com",
      approverEmail: "reviewer@example.com",
    }).ok,
    false,
  );
  assert.equal(
    validateRefundApproval({
      requestedBy: "finance@example.com",
      approverEmail: "reviewer@example.com",
      bankReference: "x",
    }).ok,
    false,
  );
  assert.equal(
    validateRefundApproval({
      requestedBy: "finance@example.com",
      approverEmail: "reviewer@example.com",
      bankReference: " UTR-123 ",
    }).ok,
    true,
  );
});

test("marking a payment matched requires bank evidence", () => {
  assert.equal(
    validateReconciliation({
      reconciliationStatus: "matched",
      bankReference: null,
      existingBankReference: null,
    }).ok,
    false,
  );
  assert.equal(
    validateReconciliation({
      reconciliationStatus: "matched",
      bankReference: "x",
    }).ok,
    false,
  );
  assert.equal(
    validateReconciliation({
      reconciliationStatus: "matched",
      existingBankReference: "NEFT-123456",
    }).ok,
    true,
  );
  assert.equal(
    validateReconciliation({
      reconciliationStatus: "unreconciled",
      bankReference: null,
    }).ok,
    true,
  );
});

test("refund requests can only be rejected by a different operator with a reason", () => {
  assert.equal(
    validateRefundRejection({
      requestedBy: "finance@example.com",
      actorEmail: "finance@example.com",
      reason: "Not approved",
    }).ok,
    false,
  );
  assert.equal(
    validateRefundRejection({
      requestedBy: "finance@example.com",
      actorEmail: "reviewer@example.com",
      reason: "No bank evidence",
    }).ok,
    true,
  );
});