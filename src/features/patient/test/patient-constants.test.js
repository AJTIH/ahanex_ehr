import { describe, expect, it } from "vitest";
import { CLINIC_DOCUMENT_TYPES, UHID_WIDTH, formatUhid } from "../constants/patient-constants";

describe("formatUhid", () => {
  it("pads to the width with the default prefix", () => {
    expect(formatUhid(1)).toBe("UH0000001");
    expect(formatUhid(1234567)).toBe("UH1234567");
  });

  it("grows past the width instead of repeating", () => {
    expect(formatUhid(12345678)).toBe("UH12345678");
    expect(String(1).padStart(UHID_WIDTH, "0")).toHaveLength(UHID_WIDTH);
  });

  it("honours a configured prefix", () => {
    expect(formatUhid(42, "TMC", 5)).toBe("TMC00042");
  });

  it("keeps document type names unique and under the 40-character column", () => {
    const names = Object.values(CLINIC_DOCUMENT_TYPES);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.length <= 40)).toBe(true);
  });
});
