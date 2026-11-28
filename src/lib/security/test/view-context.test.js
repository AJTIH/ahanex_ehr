import { describe, expect, it, vi } from "vitest";

vi.mock("geoip-lite", () => ({ default: { lookup: vi.fn() } }));
const { describeClient, describeDevice } = await import("@/lib/security/view-context");

const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

describe("describeClient location", () => {
  it.each(["10.1.2.3", "192.168.0.9", "172.16.5.5", "127.0.0.1", "::1"])("%s is the internal network", (ip) => {
    expect(describeClient({ ip, userAgent: "" }).location).toBe("Internal network");
  });

  it("an unknown or malformed address is an unknown location, and the ip is shown as unknown", () => {
    expect(describeClient({ ip: "unknown", userAgent: "" })).toMatchObject({ ip: "unknown", location: "Unknown location" });
    expect(describeClient({ ip: "not-an-ip; DROP TABLE", userAgent: "" })).toMatchObject({ ip: "unknown", location: "Unknown location" });
    expect(describeClient({ ip: undefined, userAgent: "" }).ip).toBe("unknown");
  });

  it("a public address is looked up offline and shown as city, region, country", () => {
    const lookup = vi.fn(() => ({ city: "Kochi", region: "KL", country: "IN" }));
    expect(describeClient({ ip: "8.8.8.8", userAgent: "" }, { lookup }).location).toBe("Kochi, KL, IN");
    expect(lookup).toHaveBeenCalledWith("8.8.8.8");
  });

  it("falls back when the database knows nothing, and never throws", () => {
    expect(describeClient({ ip: "8.8.8.8", userAgent: "" }, { lookup: () => null }).location).toBe("Unknown location");
    expect(describeClient({ ip: "8.8.8.8", userAgent: "" }, { lookup: () => { throw new Error("db"); } }).location).toBe("Unknown location");
  });
});

describe("describeDevice", () => {
  it("names the browser and the system", () => {
    expect(describeDevice(CHROME_WIN)).toBe("Chrome on Windows");
    expect(describeDevice(SAFARI_IPHONE)).toBe("Safari on iOS");
  });

  it("copes with an empty, missing or hostile user agent and cuts it short", () => {
    expect(describeDevice("")).toBe("Unknown device");
    expect(describeDevice(undefined)).toBe("Unknown device");
    expect(describeDevice("x".repeat(5000)).length).toBeLessThanOrEqual(160);
  });
});
