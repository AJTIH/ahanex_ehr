import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "@/proxy";

const request = (path, cookie) =>
  new NextRequest(new URL(path, "http://localhost"), cookie ? { headers: { cookie } } : undefined);

// proxy.js is only an optimistic cookie gate; the real check is getCurrentUser(). These tests pin the
// gate's behaviour so a public route is never accidentally locked and a private one never left open.
describe("proxy", () => {
  it.each(["/", "/login", "/forgot-password", "/reset-password", "/api/auth/login"])(
    "lets the public route %s through without a cookie",
    (path) => {
      expect(proxy(request(path)).headers.get("x-middleware-next")).toBe("1");
    },
  );

  it("redirects a page to /login with the original path as next", () => {
    const response = proxy(request("/roles/5/edit?tab=perms"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location"));
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/roles/5/edit?tab=perms");
  });

  it("answers a private API with a 401 JSON envelope, not a redirect", async () => {
    const response = proxy(request("/api/users/1/photo"));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      message: "Please sign in to continue.",
      code: "UNAUTHENTICATED",
    });
  });

  describe("matcher", () => {
    const matches = (path) => new RegExp(`^${config.matcher[0]}$`).test(path);

    it("keeps the upload route out of the proxy (it would buffer and truncate the body past 10 MB)", () => {
      expect(matches("/api/files/upload")).toBe(false);
    });

    it("still covers every other API and page, including the other file routes", () => {
      for (const path of ["/api/files/12/access", "/api/files/download/abc~def", "/api/users/1/photo", "/roles", "/settings/file-storage"]) {
        expect(matches(path), path).toBe(true);
      }
    });

    it("skips Next internals and static files", () => {
      for (const path of ["/_next/static/x", "/brand/logo", "/icon.svg"]) expect(matches(path), path).toBe(false);
    });
  });

  it("lets a request with a session cookie through (validity is checked server-side)", () => {
    const response = proxy(request("/modules", "chams_session=abc"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});
