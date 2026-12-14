import { describe, expect, it } from "vitest";
import { updateCampusSchema, updateOrganizationSchema } from "@/features/organization/validations/organization-validation";

describe("updateOrganizationSchema", () => {
  it("trims the name, needs the active flag and ignores a code", () => {
    expect(updateOrganizationSchema.safeParse({ name: "X" }).success).toBe(false);
    expect(updateOrganizationSchema.parse({ name: " Dental ", isActive: true, code: "HACK" })).toEqual({ name: "Dental", isActive: true });
  });

  it("rejects a blank or over-long name", () => {
    expect(updateOrganizationSchema.safeParse({ name: "  ", isActive: true }).success).toBe(false);
    expect(updateOrganizationSchema.safeParse({ name: "x".repeat(151), isActive: true }).success).toBe(false);
  });
});

describe("updateCampusSchema", () => {
  it("accepts a real IANA time zone and takes no active flag", () => {
    expect(updateCampusSchema.parse({ name: " Campus ", timezone: "Asia/Kolkata", isActive: false })).toEqual({ name: "Campus", timezone: "Asia/Kolkata", gstin: null, stateCode: null });
  });

  it("takes an optional GSTIN (upper-cased) and a two-digit state code that matches it", () => {
    expect(updateCampusSchema.parse({ name: "C", timezone: "Asia/Kolkata", gstin: " 32aabcu9603r1zm ", stateCode: "32" })).toEqual({
      name: "C",
      timezone: "Asia/Kolkata",
      gstin: "32AABCU9603R1ZM",
      stateCode: "32",
    });
    expect(updateCampusSchema.parse({ name: "C", timezone: "Asia/Kolkata", gstin: "", stateCode: "" })).toMatchObject({ gstin: null, stateCode: null });
  });

  it("rejects a bad GSTIN, a bad state code and a state code that does not match the GSTIN", () => {
    expect(updateCampusSchema.safeParse({ name: "C", timezone: "Asia/Kolkata", gstin: "39AABCU9603R1ZM" }).success).toBe(false);
    expect(updateCampusSchema.safeParse({ name: "C", timezone: "Asia/Kolkata", stateCode: "3" }).success).toBe(false);
    const mismatch = updateCampusSchema.safeParse({ name: "C", timezone: "Asia/Kolkata", gstin: "32AABCU9603R1ZM", stateCode: "29" });
    expect(mismatch.success).toBe(false);
    expect(mismatch.error.issues[0]).toMatchObject({ path: ["stateCode"], message: "The state code must match the GSTIN (32)." });
  });

  it("rejects an unknown or blank time zone", () => {
    expect(updateCampusSchema.safeParse({ name: "C", timezone: "Mars/Olympus" }).success).toBe(false);
    expect(updateCampusSchema.safeParse({ name: "C", timezone: "" }).success).toBe(false);
  });
});
