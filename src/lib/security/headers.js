// Pure (no imports) so next.config.mjs, proxy.js and the tests can all use it.

// Strict, nonce-based CSP. style-src keeps 'unsafe-inline' because Tailwind/Radix/Recharts emit
// inline style attributes; scripts - the dangerous part - are nonce-only. blob: is allowed for
// images (file viewer) and workers (pdf.js); 'wasm-unsafe-eval' is pdf.js's image decoder.
export function buildCsp(nonce, { isDev = false, secure = false } = {}) {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    isDev ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  // Forcing https would break a LAN-only http install, so only when HTTPS is declared.
  if (secure) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

// Per-request headers (they depend on the nonce / path). Set by proxy.js.
export function securityHeaders({ nonce, path, env = process.env }) {
  const headers = {
    "Content-Security-Policy": buildCsp(nonce, { isDev: env.NODE_ENV !== "production", secure: env.COOKIE_SECURE === "true" }),
    // The reset token lives in the URL of /reset-password: never leak it through Referer.
    "Referrer-Policy": path === "/reset-password" ? "no-referrer" : "strict-origin-when-cross-origin",
  };
  // Pages are per-user; API responses (e.g. profile photos) set their own caching.
  if (!path.startsWith("/api/")) headers["Cache-Control"] = "no-store";
  // Stored files are served with their own CSP (default-src 'none'; sandbox) by the download route. The page CSP must
  // not replace it, or an uploaded HTML/SVG file would run with the app's origin and scripts allowed.
  if (path.startsWith("/api/files/download/")) delete headers["Content-Security-Policy"];
  return headers;
}

// Constant headers, applied to every response (including static files) by next.config.mjs.
export function staticSecurityHeaders(env = process.env) {
  const headers = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  ];
  if (env.COOKIE_SECURE === "true") headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  return headers;
}
