import "server-only";
import { createHash, randomBytes } from "node:crypto";

// Opaque, cryptographically random token (URL-safe). Only its SHA-256 hash is ever stored.
export function generateToken() {
  return randomBytes(32).toString("base64url");
}

export function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}
