// What a small uploaded photograph may be. The type is decided from the file's own bytes, never from the client-supplied name or MIME
// type. Kept under Next's default 1 MB Server Action body limit (the browser crops and downsizes before uploading).
// Pure: no imports, so services and tests can use it freely.

export const MAX_PHOTO_BYTES = 1024 * 1024;
export const PHOTO_MIME_BY_EXT = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// "jpg" | "png" | "webp", or null when the bytes are none of them.
export function detectPhotoExtension(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}
