import { describe, expect, it } from "vitest";
import { createClinicMasterSchema, updateClinicMasterSchema } from "@/features/clinic-master/validations/clinic-master-validation";
import { CLINIC_MASTERS, clinicMasterPath, getClinicMaster } from "@/features/clinic-master/constants/clinic-masters";

const CODE_MESSAGE = "Enter 2 to 10 letters or digits, without spaces.";
const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("createClinicMasterSchema", () => {
  it("trims and upper-cases the code, trims the name and drops fields it does not know", () => {
    const parsed = createClinicMasterSchema.parse({ code: "  qmt ", name: " Quilon Medical Trust ", flag: false, isActive: false, id: 9, table: "users" });
    expect(parsed).toEqual({ code: "QMT", name: "Quilon Medical Trust", flag: false, departmentId: null, specialityId: null, amount: null });
  });

  it("takes 2 to 10 letters or digits", () => {
    for (const code of ["AB", "A1", "12", "ABCDEFGHIJ", "occasional"]) expect(createClinicMasterSchema.safeParse({ code, name: "X", flag: false }).success, code).toBe(true);
  });

  it("rejects a code with spaces, 1 character, 11 characters, a blank or punctuation, with a readable message", () => {
    for (const code of ["A B", "A", "ABCDEFGHIJK", "", "   ", "QM-T", "QM_T", "QMT.", "ക്യു"]) {
      const result = createClinicMasterSchema.safeParse({ code, name: "X", flag: false });
      expect(result.success, JSON.stringify(code)).toBe(false);
      expect(messageOf(result, "code")).toBe(CODE_MESSAGE);
    }
  });

  it("requires a name of at most 150 characters", () => {
    const blank = createClinicMasterSchema.safeParse({ code: "AB", name: "   ", flag: false });
    expect(blank.success).toBe(false);
    expect(messageOf(blank, "name")).toBe("Enter a name.");
    expect(createClinicMasterSchema.safeParse({ code: "AB", flag: false }).success).toBe(false);
    expect(createClinicMasterSchema.safeParse({ code: "AB", name: "x".repeat(150), flag: false }).success).toBe(true);
    expect(createClinicMasterSchema.safeParse({ code: "AB", name: "x".repeat(151), flag: false }).success).toBe(false);
  });

  it("needs the flag as a real boolean", () => {
    expect(createClinicMasterSchema.safeParse({ code: "AB", name: "X" }).success).toBe(false);
    expect(createClinicMasterSchema.safeParse({ code: "AB", name: "X", flag: "true" }).success).toBe(false);
    expect(createClinicMasterSchema.safeParse({ code: "AB", name: "X", flag: 1 }).success).toBe(false);
    expect(createClinicMasterSchema.parse({ code: "AB", name: "X", flag: true }).flag).toBe(true);
  });
});

describe("updateClinicMasterSchema", () => {
  it("needs the active flag", () => {
    expect(updateClinicMasterSchema.safeParse({ code: "AB", name: "X", flag: false }).success).toBe(false);
    expect(updateClinicMasterSchema.safeParse({ code: "AB", name: "X", flag: false, isActive: "false" }).success).toBe(false);
    expect(updateClinicMasterSchema.parse({ code: " ab ", name: " X ", flag: true, isActive: false, campusId: 2 })).toEqual({ code: "AB", name: "X", flag: true, departmentId: null, specialityId: null, amount: null, isActive: false });
  });

  it("applies the same code and name rules as create", () => {
    expect(updateClinicMasterSchema.safeParse({ code: "A B", name: "X", flag: false, isActive: true }).success).toBe(false);
    expect(updateClinicMasterSchema.safeParse({ code: "A", name: "X", flag: false, isActive: true }).success).toBe(false);
    expect(updateClinicMasterSchema.safeParse({ code: "ABCDEFGHIJK", name: "X", flag: false, isActive: true }).success).toBe(false);
    expect(updateClinicMasterSchema.safeParse({ code: "AB", name: " ", flag: false, isActive: true }).success).toBe(false);
  });
});

describe("amount (units per day of a frequency)", () => {
  it("reads a number, a comma decimal and blank", () => {
    expect(createClinicMasterSchema.parse({ code: "HALF", name: "X", flag: false, amount: "1.5" }).amount).toBe(1.5);
    expect(createClinicMasterSchema.parse({ code: "HALF", name: "X", flag: false, amount: "0,5" }).amount).toBe(0.5);
    expect(createClinicMasterSchema.parse({ code: "HALF", name: "X", flag: false, amount: "" }).amount).toBeNull();
  });
  it("refuses zero, too large and too many decimals", () => {
    for (const amount of ["0", "100", "1.234", "abc"]) expect(createClinicMasterSchema.safeParse({ code: "HALF", name: "X", flag: false, amount }).success, amount).toBe(false);
  });
});

describe("CLINIC_MASTERS (the one place that tells the two lists apart)", () => {
  it("lists the clinic lists with their tables and rights", () => {
    expect(Object.keys(CLINIC_MASTERS)).toEqual(["patient-categories", "relationships", "procedure-groups", "specialities", "specializations", "item-categories", "dosages", "frequencies"]);
    expect(Object.values(CLINIC_MASTERS).map((m) => [m.key, m.table, m.permission])).toEqual([
      ["patient-categories", "patient_categories", "CLINIC.CATEGORY"],
      ["relationships", "relationships", "CLINIC.RELATION"],
      ["procedure-groups", "procedure_groups", "CLINIC.PROCGROUP"],
      ["specialities", "specialities", "CLINIC.SPECIALITY"],
      ["specializations", "doctor_specializations", "CLINIC.SPECIALIZATION"],
      ["item-categories", "item_categories", "INV.CATEGORY"],
      ["dosages", "dosages", "CLINIC.DOSAGE"],
      ["frequencies", "frequencies", "CLINIC.FREQUENCY"],
    ]);
  });

  it("has no yes/no switch on any list except the Procedure groups (investigation group)", () => {
    for (const m of Object.values(CLINIC_MASTERS)) {
      if (m.key === "procedure-groups") expect(m.choice).toMatchObject({ column: "group_type", syncColumn: "is_investigation" });
      expect(m.flag, m.key).toBeNull();
    }
  });

  it("looks a list up by key and treats anything else as unknown", () => {
    expect(getClinicMaster("relationships")).toBe(CLINIC_MASTERS.relationships);
    for (const key of ["nonsense", "", undefined, null, "constructor", "__proto__", "patient_categories"]) expect(getClinicMaster(key), String(key)).toBeNull();
  });

  it("builds the list URL from the key", () => {
    expect(clinicMasterPath(CLINIC_MASTERS["patient-categories"])).toBe("/settings/clinic/patient-categories");
  });
});
