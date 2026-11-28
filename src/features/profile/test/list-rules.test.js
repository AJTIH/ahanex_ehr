import { describe, expect, it } from "vitest";
import { effectiveValidUntil, isExpired } from "@/features/profile/lib/list-rules";

describe("effectiveValidUntil", () => {
  it("is the later of validUntil and renewalValidUntil", () => {
    expect(effectiveValidUntil({ validUntil: "2024-03-31", renewalValidUntil: "2029-03-31" })).toBe("2029-03-31");
    expect(effectiveValidUntil({ validUntil: "2030-01-01", renewalValidUntil: "2029-03-31" })).toBe("2030-01-01");
  });
  it("uses whichever one exists, or null", () => {
    expect(effectiveValidUntil({ validUntil: "2024-03-31" })).toBe("2024-03-31");
    expect(effectiveValidUntil({ renewalValidUntil: "2029-03-31" })).toBe("2029-03-31");
    expect(effectiveValidUntil({})).toBeNull();
  });
  it("a renewed registration is not expired", () => {
    expect(isExpired(effectiveValidUntil({ validUntil: "2024-03-31", renewalValidUntil: "2029-03-31" }), "2026-11-22")).toBe(false);
  });
});
