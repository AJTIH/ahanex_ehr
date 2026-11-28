import { describe, expect, it } from "vitest";
import { buildCsp, securityHeaders, staticSecurityHeaders } from "@/lib/security/headers";

describe("buildCsp", () => {
  it("allows scripts only by nonce and blocks framing and plugins", () => {
    const csp = buildCsp("abc", { isDev: false });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  it("adds unsafe-eval only in development, and upgrade-insecure-requests only when secure", () => {
    expect(buildCsp("abc", { isDev: true })).toContain("'unsafe-eval'");
    expect(buildCsp("abc", { secure: false })).not.toContain("upgrade-insecure-requests");
    expect(buildCsp("abc", { secure: true })).toContain("upgrade-insecure-requests");
  });
});

describe("securityHeaders", () => {
  it("never leaks the reset token through Referer", () => {
    expect(securityHeaders({ nonce: "n", path: "/reset-password", env: {} })["Referrer-Policy"]).toBe("no-referrer");
  });

  it("marks pages no-store but leaves API caching to the route", () => {
    expect(securityHeaders({ nonce: "n", path: "/users", env: {} })["Cache-Control"]).toBe("no-store");
    expect(securityHeaders({ nonce: "n", path: "/api/users/1/photo", env: {} })["Cache-Control"]).toBeUndefined();
  });

  it("gives pages and ordinary API routes the app CSP", () => {
    expect(securityHeaders({ nonce: "n", path: "/users", env: {} })["Content-Security-Policy"]).toContain("script-src");
    expect(securityHeaders({ nonce: "n", path: "/api/files/upload", env: {} })["Content-Security-Policy"]).toContain("script-src");
  });

  it("leaves the CSP of a stored-file download to the download route (its own sandbox policy)", () => {
    const headers = securityHeaders({ nonce: "n", path: "/api/files/download/abc123", env: {} });
    expect(headers["Content-Security-Policy"]).toBeUndefined();
    expect(headers["Referrer-Policy"]).toBeDefined();
  });
});

describe("staticSecurityHeaders", () => {
  it("sends HSTS only when HTTPS is declared", () => {
    const keys = (env) => staticSecurityHeaders(env).map((h) => h.key);
    expect(keys({})).not.toContain("Strict-Transport-Security");
    expect(keys({ COOKIE_SECURE: "true" })).toContain("Strict-Transport-Security");
  });
});
