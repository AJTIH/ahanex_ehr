import { describe, expect, it } from "vitest";
import { sessionCookieName, sessionCookieNames } from "@/lib/auth/cookie-name";

describe("sessionCookieName", () => {
  it("uses the __Host- prefix only in production over declared HTTPS", () => {
    expect(sessionCookieName({ NODE_ENV: "production", COOKIE_SECURE: "true" })).toBe("__Host-chams_session");
    expect(sessionCookieName({ NODE_ENV: "production" })).toBe("chams_session");
    expect(sessionCookieName({ NODE_ENV: "development", COOKIE_SECURE: "true" })).toBe("chams_session");
  });

  it("honours SESSION_COOKIE_NAME and lists both spellings for the proxy", () => {
    expect(sessionCookieNames({ SESSION_COOKIE_NAME: "x" })).toEqual(["__Host-x", "x"]);
  });
});
