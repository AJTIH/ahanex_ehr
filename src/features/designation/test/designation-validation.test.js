import { describe, expect, it } from "vitest";
import { createDesignationSchema, updateDesignationSchema } from "@/features/designation/validations/designation-validation";

describe("createDesignationSchema", () => {
  it("trims the name, coerces the organization id and takes no code (the server issues it)", () => {
    const parsed = createDesignationSchema.parse({ organizationId: "3", name: " Staff Nurse ", code: "HACK" });
    expect(parsed).toEqual({ organizationId: 3, name: "Staff Nurse", seniorityLevelId: null });
  });

  it("rejects a blank name, a missing organization and an over-long name", () => {
    expect(createDesignationSchema.safeParse({ organizationId: "3", name: "  " }).success).toBe(false);
    expect(createDesignationSchema.safeParse({ organizationId: "", name: "X" }).success).toBe(false);
    expect(createDesignationSchema.safeParse({ organizationId: "3", name: "x".repeat(151) }).success).toBe(false);
  });
});

describe("updateDesignationSchema", () => {
  it("has no code or organization to change, and needs the active flag", () => {
    expect(updateDesignationSchema.safeParse({ name: "X" }).success).toBe(false);
    const parsed = updateDesignationSchema.parse({ name: "X", isActive: false, code: "NEW", organizationId: 9 });
    expect(parsed).toEqual({ name: "X", isActive: false, seniorityLevelId: null });
  });
});

describe("seniorityLevelId (optional)", () => {
  const base = { organizationId: "3", name: "X" };
  it("means no level when absent, blank or null", () => {
    for (const seniorityLevelId of [undefined, "", null]) expect(createDesignationSchema.parse({ ...base, seniorityLevelId }).seniorityLevelId).toBeNull();
  });

  it("takes a positive id, as a number or as the text a form sends", () => {
    expect(createDesignationSchema.parse({ ...base, seniorityLevelId: 4 }).seniorityLevelId).toBe(4);
    expect(updateDesignationSchema.parse({ name: "X", isActive: true, seniorityLevelId: "12" }).seniorityLevelId).toBe(12);
  });

  it("refuses 0, a negative id, a fraction and text", () => {
    for (const seniorityLevelId of [0, -3, 1.5, "abc"]) expect(createDesignationSchema.safeParse({ ...base, seniorityLevelId }).success, String(seniorityLevelId)).toBe(false);
  });
});
