import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { errors } from "@/lib/errors";

// Short-lived, signed download links. A token is NOT the permission: it is issued only after the owning
// module authorized the access (and an audit row was written), it names exactly one file, one user, one session and one mode (view or download), expires in seconds and can be used once. A leaked or copied link is useless to anyone else.

export const TOKEN_TTL_SECONDS = 60;

const usedTokens = new Map(); // jti -> expiry (ms). One app process on-premises; pruned as entries expire.

function secret(env = process.env) {
  const value = env.FILE_TOKEN_SECRET;
  if (!value || value.length < 32) throw new Error("FILE_TOKEN_SECRET must be set to at least 32 characters.");
  return value;
}

const sign = (body, env) => createHmac("sha256", secret(env)).update(body).digest("base64url");

function prune(now) {
  for (const [jti, expires] of usedTokens) if (expires <= now) usedTokens.delete(jti);
}

export function issueDownloadToken({ fileId, userId, sessionId, mode = "download" }, { now = Date.now(), env = process.env } = {}) {
  const payload = { f: Number(fileId), u: Number(userId), s: Number(sessionId), m: mode === "view" ? "view" : "download", e: now + TOKEN_TTL_SECONDS * 1000, j: randomBytes(12).toString("base64url") };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}~${sign(body, env)}`; // "~" not ".": a dot makes proxy.js treat the URL as a static file and skip its cookie gate
}

const denied = () => errors.forbidden("This download link is not valid or has expired.");

// Checks signature, expiry, user and session binding, and marks the token used. Returns { fileId, mode }.
export function consumeDownloadToken(token, { userId, sessionId }, { now = Date.now(), env = process.env } = {}) {
  const [body, signature] = String(token ?? "").split("~");
  if (!body || !signature) throw denied();

  const expected = Buffer.from(sign(body, env));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw denied();

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw denied();
  }
  if (payload.e <= now || payload.u !== Number(userId) || payload.s !== Number(sessionId)) throw denied();

  prune(now);
  if (usedTokens.has(payload.j)) throw denied();
  usedTokens.set(payload.j, payload.e);
  return { fileId: payload.f, mode: payload.m };
}
