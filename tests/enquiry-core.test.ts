import test from "node:test";
import assert from "node:assert/strict";
import { validateAttachments } from "../src/lib/enquiry-core";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function attachment(overrides: Record<string, unknown> = {}) {
  return {
    fileName: "site-plan.png",
    mimeType: "image/png",
    sizeBytes: png.length,
    dataBase64: png.toString("base64"),
    ...overrides,
  };
}

test("accepts a supported file when extension, MIME, bytes, and size agree", () => {
  const result = validateAttachments([attachment()]);
  assert.equal(result.ok, true);
});

test("sanitizes filename paths and rejects mismatched extensions or spoofed contents", () => {
  const sanitized = validateAttachments([attachment({ fileName: "../../site-plan.png" })]);
  assert.equal(sanitized.ok, true);
  if (sanitized.ok) assert.equal(sanitized.attachments[0].fileName, "site-plan.png");
  assert.equal(validateAttachments([attachment({ fileName: "site-plan.pdf" })]).ok, false);
  assert.equal(validateAttachments([attachment({ dataBase64: Buffer.from("not a png").toString("base64") })]).ok, false);
});

test("rejects invalid base64 and claimed sizes that differ from decoded bytes", () => {
  assert.equal(validateAttachments([attachment({ dataBase64: "%%%" })]).ok, false);
  assert.equal(validateAttachments([attachment({ sizeBytes: png.length + 1 })]).ok, false);
});

test("enforces per-file and aggregate attachment limits", () => {
  assert.equal(validateAttachments(Array.from({ length: 6 }, () => attachment())).ok, false);
  const large = Buffer.alloc(2 * 1024 * 1024, 0);
  const oneLargePng = Buffer.concat([png, large]);
  assert.equal(
    validateAttachments([
      attachment({ sizeBytes: oneLargePng.length, dataBase64: oneLargePng.toString("base64") }),
    ]).ok,
    false,
  );
});