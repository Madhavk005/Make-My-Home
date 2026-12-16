/**
 * Pure enquiry status, type, and attachment validation helpers.
 * Safe for both client and server modules and unit tests.
 */

export const ENQUIRY_STATUSES = [
  "submitted",
  "under_review",
  "info_required",
  "quotation_in_preparation",
  "quotation_sent",
  "converted",
  "rejected",
  "closed",
  // Legacy aliases retained for backward compatibility with older records
  "new",
  "contacted",
  "quoted",
  "cancelled",
] as const;

export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

export const ENQUIRY_STATUS_LABELS: Record<string, string> = {
  new: "Submitted",
  submitted: "Submitted",
  contacted: "Under Review",
  under_review: "Under Review",
  info_required: "Additional Info Required",
  quotation_in_preparation: "Quotation in Preparation",
  quoted: "Quotation Sent",
  quotation_sent: "Quotation Sent",
  converted: "Converted to Order",
  rejected: "Rejected",
  cancelled: "Closed",
  closed: "Closed",
};

export function formatEnquiryStatus(status: string | null | undefined): string {
  if (!status) return "Submitted";
  return ENQUIRY_STATUS_LABELS[status] ?? status.replace(/_/g, " ");
}

export const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

export const MAX_ATTACHMENTS_PER_ENQUIRY = 5;
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB per file
export const MAX_ATTACHMENTS_TOTAL_BYTES = 10 * 1024 * 1024;

const ALLOWED_EXTENSIONS: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
};

export type EnquiryAttachmentInput = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
};

export function sanitizeAttachmentFilename(value: string): string {
  const basename = value.replace(/\\/g, "/").split("/").at(-1) ?? "";
  return basename
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim()
    .slice(0, 180);
}

export function attachmentBytesMatchMime(mimeType: string, bytes: Uint8Array): boolean {
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
    );
  }
  if (mimeType === "application/pdf") {
    return bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  }
  return false;
}

export function validateAttachments(
  raw: unknown,
): { ok: true; attachments: EnquiryAttachmentInput[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, attachments: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: "Invalid attachments payload." };
  }
  if (raw.length > MAX_ATTACHMENTS_PER_ENQUIRY) {
    return {
      ok: false,
      error: `You can upload at most ${MAX_ATTACHMENTS_PER_ENQUIRY} supporting files.`,
    };
  }

  const attachments: EnquiryAttachmentInput[] = [];
  let totalBytes = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Invalid attachment item." };
    }
    const candidate = item as Record<string, unknown>;
    const fileName = typeof candidate.fileName === "string"
      ? sanitizeAttachmentFilename(candidate.fileName)
      : "";
    const mimeType = typeof candidate.mimeType === "string"
      ? candidate.mimeType.trim().toLowerCase()
      : "";
    const sizeBytes = candidate.sizeBytes;
    let dataBase64 = typeof candidate.dataBase64 === "string"
      ? candidate.dataBase64.trim()
      : "";

    const dataUrl = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(dataBase64);
    if (dataBase64.startsWith("data:")) {
      if (!dataUrl || dataUrl[1].toLowerCase() !== mimeType) {
        return { ok: false, error: "Attachment data is invalid." };
      }
      dataBase64 = dataUrl[2];
    }

    if (!fileName) {
      return { ok: false, error: "Attachment file name is required." };
    }
    if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return {
        ok: false,
        error: "Only JPG, PNG, WebP images and PDF documents are supported.",
      };
    }
    if (
      typeof sizeBytes !== "number" ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      sizeBytes > MAX_ATTACHMENT_BYTES
    ) {
      return {
        ok: false,
        error: "Each attachment must be under 2 MB.",
      };
    }
    const extension = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
    if (!ALLOWED_EXTENSIONS[mimeType]?.includes(extension)) {
      return { ok: false, error: "File extension does not match the supported file type." };
    }
    if (
      !dataBase64 ||
      dataBase64.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64)
    ) {
      return { ok: false, error: "Attachment data is invalid or too large." };
    }

    const bytes = Buffer.from(dataBase64, "base64");
    if (
      bytes.length !== sizeBytes ||
      bytes.length > MAX_ATTACHMENT_BYTES ||
      !attachmentBytesMatchMime(mimeType, bytes)
    ) {
      return { ok: false, error: "File contents do not match the declared type or size." };
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_ATTACHMENTS_TOTAL_BYTES) {
      return { ok: false, error: "Attachments exceed the 10 MB total limit." };
    }

    attachments.push({ fileName, mimeType, sizeBytes, dataBase64 });
  }

  return { ok: true, attachments };
}
