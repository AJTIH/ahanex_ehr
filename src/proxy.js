import { NextResponse } from "next/server";
import { sessionCookieNames } from "@/lib/auth/cookie-name";
import { securityHeaders } from "@/lib/security/headers";

// Optimistic gate only: redirects when the session cookie is absent. The cookie's validity
// (revocation, expiry, user status) is always checked server-side against the DB by
// getCurrentUser() — never trust this file alone.
//
// It also issues the per-request CSP nonce: the nonce travels to the app in the request headers
// (Next stamps it on its own scripts; the root layout reads x-nonce for the theme scripts).
const PUBLIC_PAGES = new Set(["/", "/login", "/forgot-password", "/reset-password"]);
const PUBLIC_API = new Set([
  "/api/auth/login",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
]);

function withSecurity(response, nonce, pathname) {
  for (const [name, value] of Object.entries(securityHeaders({ nonce, path: pathname }))) {
    response.headers.set(name, value);
  }
  return response;
}

export function proxy(request) {
  const { pathname, search } = request.nextUrl;
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const secure = (response) => withSecurity(response, nonce, pathname);

  const isPublic = PUBLIC_PAGES.has(pathname) || PUBLIC_API.has(pathname);
  const hasSession = sessionCookieNames().some((name) => request.cookies.get(name)?.value);

  if (!isPublic && !hasSession) {
    if (pathname.startsWith("/api/")) {
      return secure(
        NextResponse.json(
          { success: false, message: "Please sign in to continue.", code: "UNAUTHENTICATED" },
          { status: 401 },
        ),
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return secure(NextResponse.redirect(url));
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", securityHeaders({ nonce, path: pathname })["Content-Security-Policy"]);
  return secure(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  // Skip Next internals and static files (anything with a file extension), and the file-upload route: when the
  // proxy runs, Next.js buffers the request body in memory and silently truncates it past 10 MB, which would break
  // streamed uploads. That route authenticates itself (requireUserOrThrow checks the DB session), so nothing is lost.
  matcher: ["/((?!_next/|brand/|api/files/upload|.*\\..*).*)"],
};
