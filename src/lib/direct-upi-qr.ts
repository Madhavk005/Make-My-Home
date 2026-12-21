import QRCode from "qrcode";

/**
 * Generates a PNG data URL for the desktop QR fallback from a server-built
 * direct UPI Intent URI. Deliberately has no `server-only` marker so the QR
 * encoding contract can be unit tested; it is only called from server routes
 * and the quote page.
 */
export async function generateUpiQrDataUrl(upiUri: string): Promise<string> {
  if (
    typeof upiUri !== "string" ||
    !upiUri.startsWith("upi://pay?") ||
    /[\u0000-\u001f\u007f\s]/.test(upiUri)
  ) {
    throw new Error("QR fallback only encodes a validated UPI Intent URI.");
  }
  return QRCode.toDataURL(upiUri, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 320,
  });
}
