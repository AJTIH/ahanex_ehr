import "server-only";
import QRCode from "qrcode";

// Drawn on the server so the setup key never goes to a third-party QR service. The result is an
// <img>-able data URL (allowed by the CSP's img-src), so no HTML is injected into the page.
export async function qrDataUrl(otpauthUri) {
  if (typeof otpauthUri !== "string" || !otpauthUri.startsWith("otpauth://")) {
    throw new Error("A QR code can only be made from an otpauth:// link.");
  }
  const svg = await QRCode.toString(otpauthUri, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}
