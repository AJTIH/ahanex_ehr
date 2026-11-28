import { describe, expect, it } from "vitest";
import { getClientIp, UNKNOWN_IP } from "@/lib/security/client-ip";

const h = (xff) => new Headers(xff ? { "x-forwarded-for": xff } : {});

describe("getClientIp", () => {
  it("ignores X-Forwarded-For unless a proxy is trusted", () => {
    expect(getClientIp(h("9.9.9.9"), { trustProxy: false, trustedProxies: [] })).toBe(UNKNOWN_IP);
  });

  it("takes the right-most address that is not a known proxy", () => {
    expect(getClientIp(h("6.6.6.6, 203.0.113.5, 10.0.0.2"), { trustProxy: true, trustedProxies: ["10.0.0.2"] })).toBe("203.0.113.5");
  });

  it("is unknown when the header is missing or holds a non-IP", () => {
    expect(getClientIp(h(null), { trustProxy: true, trustedProxies: [] })).toBe(UNKNOWN_IP);
    expect(getClientIp(h("not-an-ip"), { trustProxy: true, trustedProxies: [] })).toBe(UNKNOWN_IP);
  });
});
