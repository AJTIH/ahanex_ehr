import { describe, expect, it } from "vitest";
import { addendumSchema, completeConsultationSchema, consultationSchema } from "../validations/consultation-validation.js";

const empty = { chiefComplaint: "", clinicalNotes: "", advice: "", followUpDate: "", bpSystolic: "", bpDiastolic: "", pulse: "", temperatureC: "", spo2: "", weightKg: "", heightCm: "", diagnoses: [""], prescriptions: [] };

describe("consultationSchema (a draft)", () => {
  it("accepts an empty form: blank vitals are null, never 0", () => {
    const d = consultationSchema.parse(empty);
    expect(d).toMatchObject({ chiefComplaint: null, followUpDate: null, bpSystolic: null, pulse: null, temperatureC: null, weightKg: null, diagnoses: [], prescriptions: [] });
  });

  it("reads typed vitals as numbers", () => {
    const d = consultationSchema.parse({ ...empty, bpSystolic: "120", bpDiastolic: "80", pulse: "72", temperatureC: "37.4", spo2: "98", weightKg: "62.5", heightCm: "168" });
    expect(d).toMatchObject({ bpSystolic: 120, bpDiastolic: 80, pulse: 72, temperatureC: 37.4, spo2: 98, weightKg: 62.5, heightCm: 168 });
  });

  it("refuses out-of-range, non-numeric and over-precise vitals, naming the field", () => {
    for (const [field, value] of [["pulse", "400"], ["spo2", "101"], ["temperatureC", "50"], ["temperatureC", "37.45"], ["pulse", "72.5"], ["weightKg", "abc"], ["bpSystolic", "10"]]) {
      const r = consultationSchema.safeParse({ ...empty, [field]: value });
      expect(r.success, `${field}=${value}`).toBe(false);
      expect(r.error.issues[0].path).toEqual([field]);
    }
  });

  it("refuses a diastolic pressure that is not lower than the systolic", () => {
    const r = consultationSchema.safeParse({ ...empty, bpSystolic: "80", bpDiastolic: "90" });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].path).toEqual(["bpDiastolic"]);
  });

  it("drops blank diagnoses and blank prescription rows", () => {
    const d = consultationSchema.parse({ ...empty, diagnoses: ["  Viral fever ", "", " "], prescriptions: [{ itemId: "", medicineName: "", dose: "", frequency: "", duration: "", quantity: "", instructions: "" }] });
    expect(d.diagnoses).toEqual(["Viral fever"]);
    expect(d.prescriptions).toEqual([]);
  });

  it("keeps a prescription picked from the item master or typed, and needs one of the two", () => {
    const d = consultationSchema.parse({ ...empty, prescriptions: [{ itemId: "4", medicineName: "", dose: "500 mg", frequency: "1-0-1", duration: "5 days", quantity: "10", instructions: "" }, { itemId: "", medicineName: "Herbal tonic", quantity: "" }] });
    expect(d.prescriptions[0]).toMatchObject({ itemId: 4, dose: "500 mg", quantity: 10, medicineName: null });
    expect(d.prescriptions[1]).toMatchObject({ itemId: null, medicineName: "Herbal tonic", quantity: null });
    expect(consultationSchema.safeParse({ ...empty, prescriptions: [{ itemId: "", medicineName: "", dose: "500 mg" }] }).success).toBe(false);
  });

  it("limits the number of lines and the length of the text", () => {
    expect(consultationSchema.safeParse({ ...empty, diagnoses: Array(11).fill("x") }).success).toBe(false);
    expect(consultationSchema.safeParse({ ...empty, chiefComplaint: "x".repeat(1001) }).success).toBe(false);
  });
});

describe("completeConsultationSchema", () => {
  it("needs a chief complaint and a diagnosis before the record can be locked", () => {
    const r = completeConsultationSchema.safeParse(empty);
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0]).sort()).toEqual(["chiefComplaint", "diagnoses"]);
    expect(completeConsultationSchema.safeParse({ ...empty, chiefComplaint: "Fever for 2 days", diagnoses: ["Viral fever"] }).success).toBe(true);
  });
});

describe("addendumSchema", () => {
  it("needs a few words", () => {
    expect(addendumSchema.safeParse({ note: " " }).success).toBe(false);
    expect(addendumSchema.parse({ note: " Culture result: negative " }).note).toBe("Culture result: negative");
  });
});
