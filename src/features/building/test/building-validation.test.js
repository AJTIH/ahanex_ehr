import { describe, expect, it } from "vitest";
import { createBuildingSchema, updateBuildingSchema } from "@/features/building/validations/building-validation";

describe("createBuildingSchema", () => {
  it("trims the name and takes no code (the server issues it)", () => {
    const parsed = createBuildingSchema.parse({  name: " Main ",  code: "HACK" });
    expect(parsed).toEqual({ name: "Main", organizationId: null });
  });

  it("takes an optional owning organization: blank is not assigned, a number is coerced, nonsense is refused", () => {
    expect(createBuildingSchema.parse({ name: "X", organizationId: "" }).organizationId).toBeNull();
    expect(createBuildingSchema.parse({ name: "X", organizationId: "3" }).organizationId).toBe(3);
    expect(createBuildingSchema.safeParse({ name: "X", organizationId: "abc" }).success).toBe(false);
    expect(createBuildingSchema.safeParse({ name: "X", organizationId: 0 }).success).toBe(false);
  });

  it("rejects a blank name and an over-long name", () => {
    expect(createBuildingSchema.safeParse({  name: "  ",  }).success).toBe(false);
    expect(createBuildingSchema.safeParse({  name: "x".repeat(151),  }).success).toBe(false);
  });
});

describe("updateBuildingSchema", () => {
  it("needs the active flag and ignores a code", () => {
    expect(updateBuildingSchema.safeParse({ name: "X",  }).success).toBe(false);
    const parsed = updateBuildingSchema.parse({ name: "X",  isActive: false, code: "NEW",  });
    expect(parsed).toEqual({ name: "X", organizationId: null, isActive: false });
  });
});
