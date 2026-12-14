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

export type EnquiryAttachmentInput = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
};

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
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Invalid attachment item." };
    }
    const candidate = item as Record<string, unknown>;
    const fileName = String(candidate.fileName ?? "").trim().slice(0, 180);
    const mimeType = String(candidate.mimeType ?? "").trim().toLowerCase();
    const sizeBytes = Number(candidate.sizeBytes ?? 0);
    const dataBase64 = String(candidate.dataBase64 ?? "").trim();

    if (!fileName) {
      return { ok: false, error: "Attachment file name is required." };
    }
    if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return {
        ok: false,
        error: "Only JPG, PNG, WebP images and PDF documents are supported.",
      };
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: "Each attachment must be under 2 MB.",
      };
    }
    if (!dataBase64 || dataBase64.length > MAX_ATTACHMENT_BYTES * 1.5) {
      return { ok: false, error: "Attachment data is invalid or too large." };
    }

    attachments.push({ fileName, mimeType, sizeBytes, dataBase64 });
  }

  return { ok: true, attachments };
}
