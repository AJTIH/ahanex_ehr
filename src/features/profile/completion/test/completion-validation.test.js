import { describe, expect, it } from "vitest";
import { dueDaysSchema, setLevelSchema } from "@/features/profile/completion/validations/completion-validation";

describe("setLevelSchema", () => {
  it("accepts a field code and a level 0 to 2, trimming the code", () => {
    expect(setLevelSchema.parse({ fieldCode: " GRADE ", level: 0 })).toEqual({ fieldCode: "GRADE", level: 0 });
    expect(setLevelSchema.parse({ fieldCode: "MARITAL_STATUS", level: "2" })).toEqual({ fieldCode: "MARITAL_STATUS", level: 2 });
  });

  it.each(["grade", "G", "GRADE; DROP", "A".repeat(41), "GRADE1", ""])("refuses the code %j", (fieldCode) => {
    const result = setLevelSchema.safeParse({ fieldCode, level: 1 });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].message).toBe("Choose a field.");
  });

  it.each([-1, 3, 1.5, "x", null, undefined])("refuses the level %j", (level) => {
    expect(setLevelSchema.safeParse({ fieldCode: "GRADE", level }).success).toBe(false);
  });
});

describe("dueDaysSchema", () => {
  it("accepts whole days from 1 to 365 (text from the form is turned into numbers)", () => {
    expect(dueDaysSchema.parse({ level1: "7", level2: 30, fromDate: "" })).toEqual({ level1: 7, level2: 30, fromDate: null });
  });

  it("takes a start date, or an empty one meaning everyone, and refuses anything else", () => {
    expect(dueDaysSchema.parse({ level1: 7, level2: 30, fromDate: "2026-11-24" }).fromDate).toBe("2026-11-24");
    for (const fromDate of ["24-11-2026", "2026-13-45", "soon"]) expect(dueDaysSchema.safeParse({ level1: 7, level2: 30, fromDate }).success).toBe(false);
  });

  it.each([0, 366, 2.5, "abc", ""])("refuses %j", (value) => {
    expect(dueDaysSchema.safeParse({ level1: value, level2: 30, fromDate: "" }).success).toBe(false);
  });
});
