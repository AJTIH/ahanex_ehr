import { describe, expect, it } from "vitest";
import { createDepartmentSchema, updateDepartmentSchema } from "@/features/department/validations/department-validation";

const valid = { organizationId: "3", name: " Recruitment " };

describe("createDepartmentSchema", () => {
  it("trims the name, coerces the organization id and takes no code (the server issues it)", () => {
    const parsed = createDepartmentSchema.parse({ ...valid, code: "HACK" });
    expect(parsed).toMatchObject({ organizationId: 3, name: "Recruitment" });
    expect(parsed).not.toHaveProperty("code");
  });

  it("turns blank optional text into null instead of an empty string", () => {
    expect(createDepartmentSchema.parse({ ...valid, description: "  ", costCentre: "" })).toMatchObject({ description: null, costCentre: null });
  });

  it("rejects a blank name, a missing organization and over-long text", () => {
    expect(createDepartmentSchema.safeParse({ ...valid, name: "  " }).success).toBe(false);
    expect(createDepartmentSchema.safeParse({ ...valid, organizationId: "" }).success).toBe(false);
    expect(createDepartmentSchema.safeParse({ ...valid, description: "x".repeat(256) }).success).toBe(false);
    expect(createDepartmentSchema.safeParse({ ...valid, costCentre: "x".repeat(31) }).success).toBe(false);
  });
});

describe("updateDepartmentSchema", () => {
  it("has no code or organization to change, and needs the active flag", () => {
    expect(updateDepartmentSchema.safeParse({ name: "X" }).success).toBe(false);
    const parsed = updateDepartmentSchema.parse({ name: "X", isActive: false, code: "NEW", organizationId: 9 });
    expect(parsed).not.toHaveProperty("code");
    expect(parsed).not.toHaveProperty("organizationId");
  });
});
