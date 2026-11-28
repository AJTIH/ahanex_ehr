// Pure (no server-only import) so proxy.js can use it. The __Host- prefix forces Secure + Path=/ + no
// Domain, but browsers reject it over plain http, so it is used only in production with
// COOKIE_SECURE=true. A LAN-only HTTP install keeps the plain name.
export function baseCookieName(env = process.env) {
  return env.SESSION_COOKIE_NAME || "chams_session";
}

export function sessionCookieName(env = process.env) {
  const base = baseCookieName(env);
  return env.NODE_ENV === "production" && env.COOKIE_SECURE === "true" ? `__Host-${base}` : base;
}

// Both spellings, for the proxy's presence check (a deploy that flips COOKIE_SECURE must not loop).
export function sessionCookieNames(env = process.env) {
  const base = baseCookieName(env);
  return [`__Host-${base}`, base];
}
