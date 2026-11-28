import "server-only";
import fs from "node:fs/promises";
import { fileTypeFromBuffer } from "file-type";
import { FILE_TYPES } from "@/features/file/constants/file-constants";

const TEXT_SCAN_BYTES = 64 * 1024;

export const extensionOf = (name) => (String(name).match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? "").toLowerCase();

// Plain text has no signature: accept only valid UTF-8 without NUL/control bytes (a binary renamed to .txt fails).
function looksLikeText(bytes) {
  for (const byte of bytes) {
    if (byte === 0 || (byte < 9) || (byte > 13 && byte < 32)) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

// Decides the file's real type from its own bytes and checks it against the extension it claims and the
// extensions the purpose allows. Returns { extension, mime } or null. The client's MIME type is never used.
export async function verifyFileType(filePath, claimedExtension, allowedExtensions) {
  const extension = claimedExtension.toLowerCase();
  const wanted = FILE_TYPES[extension];
  if (!wanted || !allowedExtensions.includes(extension)) return null;

  const handle = await fs.open(filePath, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(TEXT_SCAN_BYTES), 0, TEXT_SCAN_BYTES, 0);
    const head = buffer.subarray(0, bytesRead);
    if (wanted.detected === "text") return looksLikeText(head) ? { extension, mime: wanted.mime } : null;

    // Office files are zip archives whose type marker can sit past the first 4 KB, so sniff the whole head.
    const detected = await fileTypeFromBuffer(head);
    return detected?.ext === wanted.detected ? { extension, mime: wanted.mime } : null;
  } finally {
    await handle.close();
  }
}
