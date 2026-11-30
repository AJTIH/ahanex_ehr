import { describe, expect, it } from "vitest";
import { createCategorySchema, createProcedureSchema, updateProcedureSchema } from "../validations/procedure-validation.js";

const valid = { code: "ecg", name: " ECG ", groupId: "1", categoryId: "2", rate: "250", minAmount: "200", maxAmount: "300" };

describe("createProcedureSchema", () => {
  it("upper-cases the code, trims the name and keeps money as text with two decimals", () => {
    expect(createProcedureSchema.parse(valid)).toEqual({ code: "ECG", name: "ECG", groupId: 1, categoryId: 2, rate: "250.00", minAmount: "200.00", maxAmount: "300.00" });
  });

  it("accepts a rate equal to the minimum or the maximum", () => {
    expect(createProcedureSchema.safeParse({ ...valid, rate: "200" }).success).toBe(true);
    expect(createProcedureSchema.safeParse({ ...valid, rate: "300" }).success).toBe(true);
  });

  it("refuses a rate below the minimum or above the maximum, naming the field", () => {
    const low = createProcedureSchema.safeParse({ ...valid, minAmount: "260" });
    expect(low.success).toBe(false);
    expect(low.error.issues[0].path).toEqual(["minAmount"]);
    const high = createProcedureSchema.safeParse({ ...valid, maxAmount: "240" });
    expect(high.success).toBe(false);
    expect(high.error.issues[0].path).toEqual(["maxAmount"]);
  });

  it("refuses a bad code, an empty name, a missing group or category and amounts that are not money", () => {
    for (const bad of [{ code: "E" }, { code: "A B" }, { name: " " }, { groupId: "" }, { categoryId: "" }, { rate: "abc" }, { rate: "-5" }, { rate: "10.555" }, { minAmount: "" }]) {
      expect(createProcedureSchema.safeParse({ ...valid, ...bad }).success).toBe(false);
    }
  });
});

describe("updateProcedureSchema", () => {
  it("carries the active flag and the same range check", () => {
    expect(updateProcedureSchema.parse({ ...valid, isActive: false }).isActive).toBe(false);
    expect(updateProcedureSchema.safeParse({ ...valid, rate: "500", isActive: true }).success).toBe(false);
    expect(updateProcedureSchema.safeParse(valid).success).toBe(false); // isActive is required
  });
});

describe("createCategorySchema", () => {
  it("needs a group, a code and a name", () => {
    expect(createCategorySchema.parse({ code: "nursing", name: "Nursing", groupId: "1" })).toEqual({ code: "NURSING", name: "Nursing", groupId: 1 });
    expect(createCategorySchema.safeParse({ code: "NURSING", name: "Nursing", groupId: "" }).success).toBe(false);
  });
});
