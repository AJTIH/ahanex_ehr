import { describe, expect, it } from "vitest";
import { billingBlockers, missingClearances, missingSummary, requiredClearances } from "../rules/discharge-rules.js";
import { clearSchema, initiateSchema, summarySchema } from "../validations/discharge-validation.js";

describe("summary", () => {
  it("lists the required sections that are empty", () => {
    expect(missingSummary({ finalDiagnosis: "Pneumonia", hospitalCourse: " ", conditionAtDischarge: "Stable", followUp: null })).toEqual(["Hospital course", "Follow-up instructions"]);
    expect(missingSummary({ finalDiagnosis: "a", hospitalCourse: "b", conditionAtDischarge: "c", followUp: "d" })).toEqual([]);
  });
});

describe("clearances", () => {
  it("nursing, pharmacy and billing always; insurance only when the payment is not cash; belongings never", () => {
    expect(requiredClearances("CASH")).toEqual(["NURSING", "PHARMACY", "BILLING"]);
    expect(requiredClearances("INSURANCE")).toEqual(["NURSING", "PHARMACY", "BILLING", "INSURANCE"]);
    expect(missingClearances("CORPORATE", ["NURSING", "BILLING"])).toEqual(["PHARMACY", "INSURANCE"]);
  });
  it("what blocks a billing clearance", () => {
    expect(billingBlockers({ balance: 0, depositHeld: 0 })).toEqual([]);
    expect(billingBlockers({ balance: 100, depositHeld: 0 })).toEqual(["money is still owed"]);
    expect(billingBlockers({ balance: -5, depositHeld: 200 })).toHaveLength(2);
  });
});

describe("validation", () => {
  it("a discharge needs a known type; the summary sections are optional text", () => {
    expect(initiateSchema.safeParse({ admissionId: "70", type: "LEFT" }).success).toBe(false);
    expect(initiateSchema.parse({ admissionId: "70", type: "LAMA", typeNote: "" })).toMatchObject({ admissionId: 70, typeNote: null });
    expect(summarySchema.parse({ finalDiagnosis: " Pneumonia ", followUp: "" })).toMatchObject({ finalDiagnosis: "Pneumonia", followUp: null });
    expect(summarySchema.safeParse({ finalDiagnosis: "x".repeat(501) }).success).toBe(false);
  });
  it("a clearance names its kind", () => {
    expect(clearSchema.safeParse({ kind: "KITCHEN" }).success).toBe(false);
    expect(clearSchema.parse({ kind: "BILLING", overrideReason: "" }).overrideReason).toBeNull();
  });
});
