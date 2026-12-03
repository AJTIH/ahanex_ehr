import { describe, expect, it } from "vitest";
import { assessmentSchema, completeAssessmentSchema } from "../validations/assessment-validation.js";

const empty = { complaints: [{ complaint: "", duration: "", onset: "", severity: "", location: "", associatedSymptoms: "", previousTreatment: "" }] };
const ready = {
  complaints: [{ complaint: "Fever", duration: "3 days", severity: "MODERATE" }],
  temperatureC: "37.2",
  allergyDrug: "NO",
  allergyFood: "NO",
  allergyOther: "NO",
  allergyVerified: true,
};

describe("assessmentSchema (a draft)", () => {
  it("accepts an empty form: blank vitals are null, allergy answers stay UNKNOWN", () => {
    const d = assessmentSchema.parse(empty);
    expect(d).toMatchObject({ complaints: [], temperatureC: null, pulse: null, allergyDrug: "UNKNOWN", allergyFood: "UNKNOWN", allergyOther: "UNKNOWN", hxDiabetes: false, fallRisk: null });
  });

  it("refuses out-of-range and non-numeric vitals, naming the field", () => {
    for (const [field, value] of [["pulse", "400"], ["spo2", "101"], ["temperatureC", "37.45"], ["painScore", "11"], ["weightKg", "abc"]]) {
      const r = assessmentSchema.safeParse({ ...empty, [field]: value });
      expect(r.success, `${field}=${value}`).toBe(false);
      expect(r.error.issues[0].path).toEqual([field]);
    }
  });

  it("refuses a diastolic pressure that is not lower than the systolic", () => {
    const r = assessmentSchema.safeParse({ ...empty, bpSystolic: "80", bpDiastolic: "90" });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].path).toEqual(["bpDiastolic"]);
  });

  it("refuses a complaint row that has details but no complaint", () => {
    const r = assessmentSchema.safeParse({ complaints: [{ complaint: "", duration: "3 days" }] });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].path).toEqual(["complaints", 0, "complaint"]);
  });
});

describe("completeAssessmentSchema", () => {
  it("accepts a complete assessment", () => {
    expect(completeAssessmentSchema.safeParse(ready).success).toBe(true);
  });

  it("needs a complaint, a vital sign and the allergy verification", () => {
    const paths = (input) => completeAssessmentSchema.safeParse(input).error.issues.map((i) => i.path.join("."));
    expect(paths({ ...ready, complaints: [] })).toContain("complaints");
    expect(paths({ ...ready, temperatureC: "" })).toContain("temperatureC");
    expect(paths({ ...ready, allergyVerified: false })).toContain("allergyVerified");
  });

  it("allows an UNKNOWN allergy answer once it is verified, but a YES needs the allergen", () => {
    expect(completeAssessmentSchema.safeParse({ ...ready, allergyDrug: "UNKNOWN" }).success).toBe(true);
    const r = completeAssessmentSchema.safeParse({ ...ready, allergyDrug: "YES" });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].path).toEqual(["allergyDrugDetails"]);
  });
});
