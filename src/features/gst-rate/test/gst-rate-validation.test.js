import { describe, expect, it } from "vitest";
import { gstRateLabel, isRateInForce, normalizeGstRate, sameGstRate } from "../rules/gst-rate-rules.js";
import { createGstRateSchema, updateGstRateSchema } from "../validations/gst-rate-validation.js";

describe("normalizeGstRate", () => {
  it("writes a rate with two decimals", () => {
    expect(normalizeGstRate("5")).toBe("5.00");
    expect(normalizeGstRate(5)).toBe("5.00");
    expect(normalizeGstRate("12.5")).toBe("12.50");
    expect(normalizeGstRate(" 0 ")).toBe("0.00");
    expect(normalizeGstRate("05")).toBe("5.00");
    expect(normalizeGstRate("100")).toBe("100.00");
  });

  it("gives null for anything that is not 0 to 100 with at most two decimals", () => {
    for (const bad of ["", null, undefined, "abc", "-5", "100.01", "101", "5.125", "5,5", "1e2"]) expect(normalizeGstRate(bad)).toBeNull();
  });

  it("compares rates as numbers", () => {
    expect(sameGstRate("5", "5.00")).toBe(true);
    expect(sameGstRate(5, "5.0")).toBe(true);
    expect(sameGstRate("5", "50")).toBe(false);
    expect(sameGstRate("abc", "abc")).toBe(false);
  });

  it("labels a rate", () => {
    expect(gstRateLabel("0.00")).toBe("0% (none)");
    expect(gstRateLabel("18.00")).toBe("18%");
    expect(gstRateLabel("12.50")).toBe("12.5%");
  });
});

describe("isRateInForce", () => {
  const today = "2026-12-12";
  const row = (extra = {}) => ({ rate: "5.00", effectiveFrom: "2017-07-01", effectiveTo: null, isActive: true, ...extra });

  it("is in force when switched on and the window covers today (both ends included)", () => {
    expect(isRateInForce(row(), today)).toBe(true);
    expect(isRateInForce(row({ effectiveFrom: today }), today)).toBe(true);
    expect(isRateInForce(row({ effectiveTo: today }), today)).toBe(true);
  });

  it("is not in force when retired, ended or not started yet", () => {
    expect(isRateInForce(row({ isActive: false }), today)).toBe(false);
    expect(isRateInForce(row({ effectiveTo: "2026-12-11" }), today)).toBe(false);
    expect(isRateInForce(row({ effectiveFrom: "2026-12-13" }), today)).toBe(false);
  });
});

describe("GST rate schemas", () => {
  it("normalizes a new rate; a blank end date is no end", () => {
    expect(createGstRateSchema.parse({ rate: "40", effectiveFrom: "2025-09-22", effectiveTo: "" })).toEqual({ rate: "40.00", effectiveFrom: "2025-09-22", effectiveTo: null });
  });

  it("refuses a bad rate, a missing start and an end before the start", () => {
    expect(createGstRateSchema.safeParse({ rate: "", effectiveFrom: "2025-09-22" }).success).toBe(false);
    expect(createGstRateSchema.safeParse({ rate: "101", effectiveFrom: "2025-09-22" }).success).toBe(false);
    expect(createGstRateSchema.safeParse({ rate: "5", effectiveFrom: "" }).success).toBe(false);
    const ended = createGstRateSchema.safeParse({ rate: "5", effectiveFrom: "2025-09-22", effectiveTo: "2025-09-21" });
    expect(ended.success).toBe(false);
    expect(ended.error.issues[0]).toMatchObject({ path: ["effectiveTo"], message: "The end date cannot be before the start date." });
  });

  it("an update carries the window and the active flag only (the rate is dropped)", () => {
    expect(updateGstRateSchema.parse({ rate: "7", effectiveFrom: "2017-07-01", effectiveTo: "2025-09-21", isActive: false })).toEqual({
      effectiveFrom: "2017-07-01",
      effectiveTo: "2025-09-21",
      isActive: false,
    });
  });
});
