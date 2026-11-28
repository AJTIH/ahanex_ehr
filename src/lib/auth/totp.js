import "server-only";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

// RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 s) written against Node's crypto so no extra dependency
// is needed. Secrets are base32 (what authenticator apps expect).

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const DIGITS = 6;
const PERIOD = 30;

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  const clean = text.toUpperCase().replace(/[=\s]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 character.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export const generateSecret = () => base32Encode(randomBytes(20));

export function totpCode(secret, atMs = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 1000 / PERIOD)));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

// Returns the matched time step (so the caller can refuse a replay of the same step) or null.
// Every candidate step is compared, so timing does not reveal which offset matched.
export function verifyTotp(secret, code, atMs = Date.now(), { window = 1 } = {}) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const step = Math.floor(atMs / 1000 / PERIOD);
  let matched = null;
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = totpCode(secret, (step + offset) * PERIOD * 1000);
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(code)) && matched === null) matched = step + offset;
  }
  return matched;
}

export function otpauthUri({ secret, account, issuer }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${PERIOD}`;
}

// MFA_ENCRYPTION_KEY: 32 random bytes, base64. Independent sub-keys are derived for encryption and
// for the recovery-code HMAC so neither use can be turned against the other.
function masterKey() {
  const raw = process.env.MFA_ENCRYPTION_KEY;
  if (!raw) throw new Error("MFA_ENCRYPTION_KEY is not set.");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
  return key;
}

const subKey = (info) => Buffer.from(hkdfSync("sha256", masterKey(), "chams-mfa-salt", info, 32));

// Recovery codes carry ~50 bits, so they are stored as an HMAC keyed with a server secret: a
// leaked table alone cannot be brute-forced.
export function hashRecoveryCode(code) {
  const normalised = String(code).toLowerCase().replace(/[^a-z2-7]/g, "");
  return createHmac("sha256", subKey("chams-mfa-recovery-v1")).update(normalised).digest("hex");
}

// SMS one-time codes are only 6 digits, so the hash is keyed with a server secret and bound to the user: a
// leaked table alone cannot be reversed, and a code cannot be replayed for another account.
export function hashOtp(userId, code) {
  return createHmac("sha256", subKey("chams-otp-v1")).update(`${userId}:${String(code).trim()}`).digest("hex");
}

export function generateRecoveryCodes(count = 8) {
  const plain = Array.from({ length: count }, () => {
    const chars = Array.from(randomBytes(10), (byte) => ALPHABET[byte & 31].toLowerCase()).join("");
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
  return { plain, hashes: plain.map(hashRecoveryCode) };
}

// iv(12) | tag(16) | ciphertext — AES-256-GCM.
export function encryptSecret(secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", subKey("chams-mfa-secret-v1"), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptSecret(blob) {
  const decipher = createDecipheriv("aes-256-gcm", subKey("chams-mfa-secret-v1"), blob.subarray(0, 12));
  decipher.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString("utf8");
}
