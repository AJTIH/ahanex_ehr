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
    expect(updateCampusSchema.parse({ name: " Campus ", timezone: "Asia/Kolkata", isActive: false })).toEqual({ name: "Campus", timezone: "Asia/Kolkata" });
  });

  it("rejects an unknown or blank time zone", () => {
    expect(updateCampusSchema.safeParse({ name: "C", timezone: "Mars/Olympus" }).success).toBe(false);
    expect(updateCampusSchema.safeParse({ name: "C", timezone: "" }).success).toBe(false);
  });
});
