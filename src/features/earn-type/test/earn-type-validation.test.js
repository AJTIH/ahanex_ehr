import { describe, expect, it } from "vitest";
import { createEarnTypeSchema, updateEarnTypeSchema } from "@/features/earn-type/validations/earn-type-validation";

describe("createEarnTypeSchema", () => {
  it("trims and collapses the name and keeps a valid kind", () => {
    expect(createEarnTypeSchema.parse({ name: "  Fixed   wages ", kind: "EARNING" })).toEqual({ name: "Fixed wages", kind: "EARNING" });
    expect(createEarnTypeSchema.parse({ name: "Deductions", kind: "DEDUCTION" }).kind).toBe("DEDUCTION");
  });

  it("needs a name and one of the two kinds", () => {
    const blank = createEarnTypeSchema.safeParse({ name: "   ", kind: "EARNING" });
    expect(blank.error.issues.map((i) => i.message)).toContain("Enter a name.");
    expect(createEarnTypeSchema.safeParse({ name: "Bonus", kind: "BONUS" }).success).toBe(false);
    expect(createEarnTypeSchema.safeParse({ name: "Bonus" }).error.issues.map((i) => i.message)).toContain("Choose earning or deduction.");
  });

  it("refuses a name longer than 150 characters", () => {
    expect(createEarnTypeSchema.safeParse({ name: "x".repeat(151), kind: "EARNING" }).success).toBe(false);
  });
});

describe("updateEarnTypeSchema", () => {
  it("also needs the Active flag as a boolean", () => {
    expect(updateEarnTypeSchema.parse({ name: "Earnings", kind: "EARNING", isActive: false }).isActive).toBe(false);
    expect(updateEarnTypeSchema.safeParse({ name: "Earnings", kind: "EARNING" }).success).toBe(false);
  });
});
