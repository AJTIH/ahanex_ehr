import "server-only";
import { createHmac } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { isCommonPassword } from "@/lib/auth/common-passwords";

// Argon2id (algorithm 2), above the OWASP minimum (19 MiB, 2 iterations, 1 lane). Tune on the
// production server to roughly 150-300 ms per hash.
const OPTIONS = { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1 };
const MAX_LENGTH = 128;
const MAX_CONCURRENT_HASHES = 4;

// Stored hashes are "pp1$" + the Argon2id PHC string, where Argon2 hashed HMAC-SHA256(NFKC(password),
// PASSWORD_PEPPER) instead of the password: a database-only leak cannot be cracked without the server
// secret, and Argon2 always sees a fixed-length input. A hash WITHOUT the prefix is a legacy plain
// Argon2id hash: it still verifies, and passwordNeedsRehash() reports it so the next sign-in upgrades it.
// "pp1" is the pepper version, so a later rotation can add "pp2" without a schema change.
const PEPPER_PREFIX = "pp1$";
const PEPPER_MISSING = "PASSWORD_PEPPER is not set.";

function pepper() {
  const value = process.env.PASSWORD_PEPPER;
  if (!value) throw new Error(PEPPER_MISSING);
  return value;
}

export function applyPepper(password) {
  return createHmac("sha256", pepper()).update(String(password).normalize("NFKC")).digest("hex");
}

// Small semaphore so a login flood cannot hold 64 MiB x N in memory at once.
let running = 0;
const waiting = [];
async function withSlot(task) {
  if (running >= MAX_CONCURRENT_HASHES) await new Promise((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await task();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

// Rules a zod schema cannot express: personal data and the common-password deny-list. Length and
// character-class rules stay in passwordSchema (auth-validation.js).
export function validatePasswordPolicy(password, { username = "", email = "" } = {}) {
  if (typeof password !== "string") return { ok: false, message: "Password is required." };
  if (password.includes("\u0000")) return { ok: false, message: "Password contains an invalid character." };
  if ([...password].length > MAX_LENGTH) return { ok: false, message: `Password must be at most ${MAX_LENGTH} characters.` };

  const lowered = password.normalize("NFKC").toLowerCase();
  const personal = [username, String(email ?? "").split("@")[0]]
    .map((value) => String(value ?? "").trim().toLowerCase())
    .filter((value) => value.length >= 3);
  if (personal.some((value) => lowered.includes(value))) {
    return { ok: false, message: "Password must not contain your username or email." };
  }
  if (isCommonPassword(lowered)) return { ok: false, message: "That password is too common. Choose something less guessable." };
  return { ok: true };
}

export async function hashPassword(plain) {
  const peppered = applyPepper(plain);
  return PEPPER_PREFIX + (await withSlot(() => hash(peppered, OPTIONS)));
}

// True for a legacy (unpeppered) hash, or one made with weaker parameters than the current ones.
export function passwordNeedsRehash(stored) {
  const value = String(stored ?? "");
  if (!value.startsWith(PEPPER_PREFIX)) return true;
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(value.slice(PEPPER_PREFIX.length));
  if (!match) return true;
  return (
    Number(match[1]) < OPTIONS.memoryCost || Number(match[2]) < OPTIONS.timeCost || Number(match[3]) < OPTIONS.parallelism
  );
}

export async function verifyPassword(passwordHash, plain) {
  try {
    if (typeof passwordHash !== "string" || typeof plain !== "string") return false;
    const peppered = passwordHash.startsWith(PEPPER_PREFIX);
    const phc = peppered ? passwordHash.slice(PEPPER_PREFIX.length) : passwordHash;
    const material = peppered ? applyPepper(plain) : plain;
    return await withSlot(() => verify(phc, material));
  } catch (error) {
    // A missing pepper is a deployment fault, not a wrong password: surface it instead of locking everyone out silently.
    if (error?.message === PEPPER_MISSING) throw error;
    return false; // malformed hash must behave like a wrong password, never throw details
  }
}

// Verified against when the account does not exist so unknown and known usernames cost the same.
let dummyHash;
export async function verifyAgainstDummy(plain) {
  dummyHash ??= hashPassword("dummy-password-for-timing-equalisation");
  await verifyPassword(await dummyHash, plain);
  return false;
}
