import { describe, expect, it } from "vitest";
import { FIELD_RULES, percentFor } from "@/features/profile/completion/rules/filled";

const FULL = { date_of_birth: "1990-01-01", gender: "MALE", marital_status: "SINGLE", blood_group_id: 1, religion_id: 1, nationality_id: 1, grade_id: 2, mobile_no: "9876543210", secondary_phone: "9000000000", phone: "0471123456", has_permanent: 1, has_present: 1, language_count: 2, is_doctor: 0, doctor_type_id: null, registration_count: 0 };
const field = (fieldCode, doctorOnly = false) => ({ fieldCode, doctorOnly });

describe("FIELD_RULES", () => {
  it("has a rule for every seeded checklist code", () => {
    for (const code of ["DOB", "GENDER", "MARITAL_STATUS", "BLOOD_GROUP", "RELIGION", "NATIONALITY", "GRADE", "MOBILE", "SECONDARY_PHONE", "LANDLINE", "PERMANENT_ADDRESS", "PRESENT_ADDRESS", "LANGUAGES", "DOCTOR_TYPE", "COUNCIL_REGISTRATION"]) {
      expect(FIELD_RULES[code], code).toBeTypeOf("function");
    }
  });

  it("treats blank text and zero counts as not filled", () => {
    expect(FIELD_RULES.MOBILE({ mobile_no: "  " })).toBe(false);
    expect(FIELD_RULES.PERMANENT_ADDRESS({ has_permanent: 0 })).toBe(false);
    expect(FIELD_RULES.GRADE({ grade_id: null })).toBe(false);
    expect(FIELD_RULES.GRADE(FULL)).toBe(true);
  });
});

describe("percentFor", () => {
  it("is the share of counted fields that are filled, rounded down", () => {
    const facts = { ...FULL, grade_id: null };
    expect(percentFor(facts, [field("DOB"), field("GENDER"), field("GRADE")])).toMatchObject({ filled: 2, total: 3, percent: 66, missing: ["GRADE"] });
  });

  it("is 100 when every counted field is filled", () => {
    expect(percentFor(FULL, [field("DOB"), field("MOBILE")]).percent).toBe(100);
  });

  it("is 100 (not a division by zero) when nothing is counted", () => {
    expect(percentFor({}, [])).toMatchObject({ percent: 100, total: 0 });
  });

  it("skips doctor-only fields for a non-doctor and counts them for a doctor", () => {
    const counted = [field("DOB"), field("DOCTOR_TYPE", true)];
    expect(percentFor(FULL, counted).percent).toBe(100);
    expect(percentFor({ ...FULL, is_doctor: 1 }, counted)).toMatchObject({ percent: 50, missing: ["DOCTOR_TYPE"] });
  });

  it("treats a field code with no rule as not filled", () => {
    expect(percentFor(FULL, [field("UNKNOWN")]).percent).toBe(0);
  });
});
