import { describe, expect, it } from "vitest";
import { createPayHeadSchema, updatePayHeadSchema } from "@/features/pay-head/validations/pay-head-validation";
import { TREATMENT_FLAGS } from "@/features/pay-head/constants/treatments";

describe("createPayHeadSchema", () => {
  it("trims the name, coerces the earn type id and defaults every treatment flag to false", () => {
    const data = createPayHeadSchema.parse({ name: "  Basic   + DA ", earnTypeId: "7", nature: "FIXED" });
    expect(data).toMatchObject({ name: "Basic + DA", earnTypeId: 7, nature: "FIXED" });
    for (const flag of TREATMENT_FLAGS) expect(data[flag.key], flag.key).toBe(false);
  });

  it("has the eight treatment flags of the design", () => {
    expect(TREATMENT_FLAGS.map((f) => f.key)).toEqual(["isCodeWage", "inPfWages", "inEsiWages", "inPtBase", "inLwfBase", "inTdsTaxable", "inBonusBase", "inGratuityBase"]);
    expect(TREATMENT_FLAGS.map((f) => f.column)).toEqual(["is_code_wage", "in_pf_wages", "in_esi_wages", "in_pt_base", "in_lwf_base", "in_tds_taxable", "in_bonus_base", "in_gratuity_base"]);
  });

  it("keeps a ticked flag", () => {
    expect(createPayHeadSchema.parse({ name: "Basic", earnTypeId: 1, nature: "FIXED", isCodeWage: true, inPfWages: true }).inPfWages).toBe(true);
  });

  it("needs a name, an earn type and a nature from the list", () => {
    const missing = createPayHeadSchema.safeParse({ name: " ", earnTypeId: "", nature: "DAILY" });
    const messages = missing.error.issues.map((i) => i.message);
    expect(messages).toContain("Enter a name.");
    expect(messages).toContain("Choose an earn type.");
    expect(messages).toContain("Choose fixed or variable.");
  });
});

describe("updatePayHeadSchema", () => {
  it("also needs the Active flag", () => {
    expect(updatePayHeadSchema.safeParse({ name: "Basic", earnTypeId: 1, nature: "FIXED", isActive: true }).success).toBe(true);
    expect(updatePayHeadSchema.safeParse({ name: "Basic", earnTypeId: 1, nature: "FIXED" }).success).toBe(false);
  });
});
