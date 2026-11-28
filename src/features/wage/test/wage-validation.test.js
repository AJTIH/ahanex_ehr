import { describe, expect, it } from "vitest";
import { addLineSchema, changeLineSchema, endLineSchema, idSchema } from "@/features/wage/validations/wage-validation";

const MESSAGE = "Enter a monthly amount greater than 0, with up to 2 decimals.";
const messages = (result) => result.error.issues.map((issue) => issue.message);

describe("addLineSchema", () => {
  it("accepts a head, a monthly amount and a real day, and keeps the amount a string", () => {
    expect(addLineSchema.parse({ payHeadId: "5", amount: "1500.10", effectiveFrom: "2026-03-01" })).toEqual({ payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-03-01" });
    expect(addLineSchema.parse({ payHeadId: 5, amount: " 4000 ", effectiveFrom: "2026-03-01" }).amount).toBe("4000");
  });

  it("refuses zero, negative, three-decimal, exponent, blank, comma and over-long amounts with one message", () => {
    for (const amount of ["0", "0.00", "-1", "1.234", "1e3", " ", "", "1,500", "12345678901", "abc"]) {
      expect(messages(addLineSchema.safeParse({ payHeadId: 5, amount, effectiveFrom: "2026-03-01" })), amount).toContain(MESSAGE);
    }
  });

  it("refuses a number where a string is expected (an amount is never a float)", () => {
    expect(messages(addLineSchema.safeParse({ payHeadId: 5, amount: 1500.1, effectiveFrom: "2026-03-01" }))).toContain(MESSAGE);
  });

  it("needs a pay head and a real day", () => {
    expect(messages(addLineSchema.safeParse({ payHeadId: "", amount: "100", effectiveFrom: "2026-03-01" }))).toContain("Choose a pay head.");
    expect(addLineSchema.safeParse({ payHeadId: 5, amount: "100", effectiveFrom: "2026-02-30" }).success).toBe(false);
    expect(addLineSchema.safeParse({ payHeadId: 5, amount: "100", effectiveFrom: "" }).success).toBe(false);
    expect(addLineSchema.safeParse({ payHeadId: 5, amount: "100" }).success).toBe(false);
  });
});

describe("changeLineSchema and endLineSchema", () => {
  it("a change needs an amount and the day it starts; anything else sent is dropped", () => {
    expect(changeLineSchema.parse({ amount: "2500.00", effectiveFrom: "2026-04-01", payHeadId: 9 })).toEqual({ amount: "2500.00", effectiveFrom: "2026-04-01" });
    expect(changeLineSchema.safeParse({ amount: "0", effectiveFrom: "2026-04-01" }).success).toBe(false);
  });

  it("an end needs a real day", () => {
    expect(endLineSchema.parse({ effectiveTo: "2026-06-30" })).toEqual({ effectiveTo: "2026-06-30" });
    expect(endLineSchema.safeParse({ effectiveTo: "30-06-2026" }).success).toBe(false);
  });
});

describe("idSchema", () => {
  it("reads a positive whole number and refuses the rest", () => {
    expect(idSchema.parse("41")).toBe(41);
    for (const bad of ["0", "-1", "1.5", "abc", ""]) expect(idSchema.safeParse(bad).success, bad).toBe(false);
  });
});
