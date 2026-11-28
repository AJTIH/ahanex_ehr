import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { AppError } from "@/lib/errors";

// Field-level encryption for sensitive employee profile values (PAN, Aadhaar, bank numbers...) at rest.
//
//  - AES-256-GCM, a fresh random 12-byte IV per value, 16-byte auth tag.
//  - Stored format: v1:<iv base64>:<tag base64>:<cipher base64>
//  - The key is PROFILE_ENCRYPTION_KEY (base64 of exactly 32 bytes), read per call. A missing/invalid key fails closed, and so
//    does the public development key of .env.example when NODE_ENV is "production".
//  - hashValue gives a deterministic keyed hash of the normalised value so duplicates can be detected without
//    decrypting. Its HMAC key is derived from the encryption key (domain separation), so the two never share a key.
//
// Every failure throws the same generic error: it never carries a value, a key or a ciphertext.
// Losing the key makes every stored value unreadable - back it up off the server.

const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HASH_DOMAIN = "profile-hash-v1";
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function fail() {
  return new AppError("Profile encryption is not available.", { code: "PROFILE_CRYPTO", status: 500 });
}

// The development/test value published in .env.example (32 bytes of 0x0b). Anyone can read it, so every run except an automated
// test run (NODE_ENV=test) refuses it: a staging server, or a server started without NODE_ENV, must not encrypt with a public key.
const PUBLISHED_DEV_KEY = Buffer.alloc(KEY_BYTES, 11).toString("base64");

function loadKey(env) {
  const source = env ?? process.env;
  const raw = String(source.PROFILE_ENCRYPTION_KEY ?? "").trim();
  if (!raw || !BASE64.test(raw)) throw fail();
  if (raw === PUBLISHED_DEV_KEY && (source.NODE_ENV ?? process.env.NODE_ENV) !== "test") throw fail();
  const key = Buffer.from(raw, "base64");
  // Round trip catches anything the decoder silently ignored.
  if (key.length !== KEY_BYTES || key.toString("base64") !== raw) throw fail();
  return key;
}

function strictBase64(part, expectedBytes) {
  if (!BASE64.test(part)) throw fail();
  const buf = Buffer.from(part, "base64");
  if (expectedBytes !== undefined && buf.length !== expectedBytes) throw fail();
  return buf;
}

export function encryptValue(plain, env) {
  const key = loadKey(env);
  try {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const sealed = Buffer.concat([cipher.update(String(plain ?? ""), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString("base64"), tag.toString("base64"), sealed.toString("base64")].join(":");
  } catch {
    throw fail();
  }
}

export function decryptValue(stored, env) {
  const key = loadKey(env);
  try {
    const parts = String(stored ?? "").split(":");
    if (parts.length !== 4 || parts[0] !== VERSION) throw fail();
    const iv = strictBase64(parts[1], IV_BYTES);
    const tag = strictBase64(parts[2], TAG_BYTES);
    const sealed = strictBase64(parts[3]);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed), decipher.final()]).toString("utf8");
  } catch {
    throw fail();
  }
}

function stripped(plain) {
  return String(plain ?? "").replace(/[\s-]+/g, "");
}

// PAN / Aadhaar / passport: upper-case without spaces or hyphens. Other kinds: trim + upper-case only.
export function normalise(kind, plain) {
  if (kind === "pan" || kind === "aadhaar" || kind === "passport") return stripped(plain).toUpperCase();
  return String(plain ?? "").trim().toUpperCase();
}

export function hashValue(plain, env, kind) {
  const key = loadKey(env);
  const hashKey = createHmac("sha256", key).update(HASH_DOMAIN).digest();
  const normalised = kind ? normalise(kind, plain) : stripped(plain).toUpperCase();
  return createHmac("sha256", hashKey).update(normalised).digest("hex");
}

// The clear tail kept for display and search. A short value (under 8 characters) keeps no tail: the tail would be most of the value.
export const MIN_LENGTH_FOR_TAIL = 8;
export function last4(plain) {
  const value = stripped(plain);
  return value.length >= MIN_LENGTH_FOR_TAIL ? value.slice(-4) : "";
}

export function maskValue(last4Value, length = 4) {
  const tail = String(last4Value ?? "");
  if (!tail) return "";
  return "•".repeat(Math.max(0, length)) + tail;
}
