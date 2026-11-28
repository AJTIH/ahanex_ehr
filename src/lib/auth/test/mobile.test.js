import { describe, expect, it } from "vitest";
import { maskMobile, normaliseMobile } from "@/lib/auth/mobile";

describe("normaliseMobile", () => {
  it("accepts a plain 10-digit Indian mobile number", () => {
    expect(normaliseMobile("9876543210")).toBe("9876543210");
  });

  it("tidies spaces, dashes, +91 and a leading 0", () => {
    expect(normaliseMobile("98765 43210")).toBe("9876543210");
    expect(normaliseMobile("+91 98765-43210")).toBe("9876543210");
    expect(normaliseMobile("919876543210")).toBe("9876543210");
    expect(normaliseMobile("09876543210")).toBe("9876543210");
  });

  it("refuses numbers that are too short, too long or start with 0-5", () => {
    for (const bad of ["12345", "98765432", "98765432101", "5876543210", "0123456789", "", null, undefined, "abcdefghij"]) {
      expect(normaliseMobile(bad)).toBeNull();
    }
  });
});

describe("maskMobile", () => {
  it("shows only the last four digits", () => {
    expect(maskMobile("9876543210")).toBe("••••••3210");
  });

  it("never reveals a short or missing number", () => {
    expect(maskMobile("123")).toBe("••••");
    expect(maskMobile(null)).toBe("••••");
  });
});
