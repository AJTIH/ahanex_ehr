import { describe, expect, it } from "vitest";
import { createFloorSchema, updateFloorSchema } from "@/features/floor/validations/floor-validation";

describe("createFloorSchema", () => {
  it("trims the name, coerces the building id and takes no code (the server issues it)", () => {
    const parsed = createFloorSchema.parse({ buildingId: "3", name: " Main ", levelNumber: "2", code: "HACK" });
    expect(parsed).toEqual({ buildingId: 3, name: "Main", levelNumber: 2, });
  });

  it("rejects a blank name and an over-long name", () => {
    expect(createFloorSchema.safeParse({ buildingId: "3", name: "  ", levelNumber: 0, }).success).toBe(false);
    expect(createFloorSchema.safeParse({ buildingId: "3", name: "x".repeat(151), levelNumber: 0, }).success).toBe(false);
  });

  it("needs a building", () => {
    expect(createFloorSchema.safeParse({ buildingId: "", name: "X", levelNumber: 0, }).success).toBe(false);
  });

  it("needs a whole level between -20 and 200", () => {
    expect(createFloorSchema.safeParse({ buildingId: "3", name: "X", levelNumber: 1.5 }).success).toBe(false);
    expect(createFloorSchema.safeParse({ buildingId: "3", name: "X", levelNumber: -21 }).success).toBe(false);
    expect(createFloorSchema.safeParse({ buildingId: "3", name: "X", levelNumber: 201 }).success).toBe(false);
    expect(createFloorSchema.safeParse({ buildingId: "3", name: "X", levelNumber: -1 }).success).toBe(true);
  });
});

describe("updateFloorSchema", () => {
  it("needs the active flag and ignores a codeor building", () => {
    expect(updateFloorSchema.safeParse({ name: "X", levelNumber: 0, }).success).toBe(false);
    const parsed = updateFloorSchema.parse({ name: "X", levelNumber: 0, isActive: false, code: "NEW", buildingId: 9 });
    expect(parsed).toEqual({ name: "X", levelNumber: 0, isActive: false });
  });
});
