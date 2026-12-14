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

describe("procedure requests", () => {
  const base = { chiefComplaint: "Knee pain", diagnoses: ["OA knee"], prescriptions: [] };

  it("accepts a procedure with a schedule, sessions and instructions", () => {
    const parsed = consultationSchema.parse({ ...base, procedures: [{ procedureId: "4", schedule: "DAILY", sessions: "5", instructions: " after food " }] });
    expect(parsed.procedures).toEqual([{ procedureId: 4, schedule: "DAILY", sessions: 5, instructions: "after food" }]);
  });

  it("has no procedures when none are sent, and ignores an empty row", () => {
    expect(consultationSchema.parse(base).procedures).toEqual([]);
    expect(consultationSchema.parse({ ...base, procedures: [{ procedureId: "", schedule: "ONCE", sessions: "", instructions: "" }] }).procedures).toEqual([]);
  });

  it("refuses an unknown schedule and the same procedure twice with the same schedule", () => {
    expect(consultationSchema.safeParse({ ...base, procedures: [{ procedureId: "4", schedule: "HOURLY", sessions: "" }] }).success).toBe(false);
    const twice = [
      { procedureId: "4", schedule: "ONCE", sessions: "" },
      { procedureId: "4", schedule: "ONCE", sessions: "" },
    ];
    expect(consultationSchema.safeParse({ ...base, procedures: twice }).success).toBe(false);
  });
});

describe("investigation requests", () => {
  const base = { chiefComplaint: "Fever", diagnoses: ["Viral fever"], prescriptions: [] };

  it("accepts an investigation with an investigation schedule", () => {
    const parsed = consultationSchema.parse({ ...base, investigations: [{ procedureId: "8", schedule: "FASTING", sessions: "", instructions: " before breakfast " }] });
    expect(parsed.investigations).toEqual([{ procedureId: 8, schedule: "FASTING", sessions: null, instructions: "before breakfast" }]);
  });

  it("has none when none are sent, and refuses a schedule that is not its own", () => {
    expect(consultationSchema.parse(base).investigations).toEqual([]);
    expect(consultationSchema.safeParse({ ...base, investigations: [{ procedureId: "8", schedule: "NOT_A_SCHEDULE" }] }).success).toBe(false);
    expect(consultationSchema.safeParse({ ...base, procedures: [{ procedureId: "8", schedule: "FASTING" }] }).success).toBe(false);
    expect(consultationSchema.safeParse({ ...base, investigations: [{ procedureId: "8", schedule: "FASTING" }] }).success).toBe(true);
    expect(consultationSchema.safeParse({ ...base, investigations: [{ procedureId: "8", schedule: "THRICE_DAILY", sessions: "3" }] }).success).toBe(true);
  });
});

describe("IP admission request", () => {
  const base = { chiefComplaint: "Fever", diagnoses: ["Pneumonia"], prescriptions: [] };
  const admission = { admissionType: "EMERGENCY", priority: "URGENT", departmentId: "", bedCategory: "ICU", provisionalDiagnosis: "", reason: "", expectedStayDays: "3", insuranceType: "INSURANCE", remarks: "" };

  it("is none unless advised, and a draft may leave the reason empty", () => {
    expect(consultationSchema.parse(base).admission).toBeNull();
    const parsed = consultationSchema.parse({ ...base, admission });
    expect(parsed.admission).toMatchObject({ admissionType: "EMERGENCY", departmentId: null, expectedStayDays: 3, reason: null });
  });

  it("asks for the reason and the provisional diagnosis when completing", () => {
    const result = completeConsultationSchema.safeParse({ ...base, admission });
    expect(result.success).toBe(false);
    expect(result.error.issues.map((i) => i.path.join("."))).toEqual(expect.arrayContaining(["admission.reason", "admission.provisionalDiagnosis"]));
    expect(completeConsultationSchema.safeParse({ ...base, admission: { ...admission, reason: "Needs ICU care", provisionalDiagnosis: "Pneumonia" } }).success).toBe(true);
  });

  it("needs a room type, and upper-cases its code (the service checks it is an active one)", () => {
    expect(consultationSchema.safeParse({ ...base, admission: { ...admission, bedCategory: "" } }).success).toBe(false);
    expect(consultationSchema.parse({ ...base, admission: { ...admission, bedCategory: " acdlx " } }).admission.bedCategory).toBe("ACDLX");
  });
});
