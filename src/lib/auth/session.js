import "server-only";
import { cookies } from "next/headers";
import { authConfig } from "@/lib/auth/config";
import { sessionCookieName } from "@/lib/auth/cookie-name";
import { generateToken, sha256 } from "@/lib/auth/tokens";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";

// "Keep me signed in" ticked -> persistent cookie bounded by the absolute lifetime; unticked ->
// browser-session cookie (gone when the browser closes). The DB idle/absolute expiry is
// authoritative either way.
function cookieOptions(remember = true) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    ...(remember ? { maxAge: authConfig.absoluteHours * 60 * 60 } : {}),
  };
}

// Creates a brand-new session (fresh token every login = no session fixation) and sets the cookie.
export async function createSession({ userId, activeCampusId, ip, userAgent, remember = true }, conn) {
  const token = generateToken();
  const sessionId = await sessionRepository.insertSession(
    {
      userId,
      tokenHash: sha256(token),
      activeCampusId,
      ip,
      userAgent,
      idleMinutes: authConfig.idleMinutes,
      absoluteHours: authConfig.absoluteHours,
    },
    conn,
  );
  const jar = await cookies();
  jar.set(sessionCookieName(), token, cookieOptions(remember));
  return sessionId;
}

export async function readSessionToken() {
  const jar = await cookies();
  return jar.get(sessionCookieName())?.value ?? null;
}

// Returns the valid session row (with owner info) for the request's cookie, or null.
// Refreshes the sliding idle window at most once a minute.
export async function findCurrentSession() {
  const token = await readSessionToken();
  if (!token) return null;
  const session = await sessionRepository.findValidByTokenHash(sha256(token));
  if (!session) return null;
  if (Number(session.needs_touch)) {
    await sessionRepository.touch(session.session_id, authConfig.idleMinutes);
  }
  return session;
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.set(sessionCookieName(), "", { ...cookieOptions(), maxAge: 0 });
}
