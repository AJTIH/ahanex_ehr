import { describe, expect, it } from "vitest";
import { assertSelectOnly } from "@/features/hr-master/import/sql-guard";
import { ALL_LIST_QUERIES } from "../import/list-queries";
import { MAX_ROWS, buildListWrites, mergeListPlans, planExperience, planQualifications, planRegistrations, planRelatives } from "../import/list-plan";

const codes = (plan) => plan.issues.map((i) => i.code);
const qual = (patch = {}) => ({ em_id: 1, em_education: 3, em_course: 11, em_specialization: 0, em_univ_institute: 0, em_board: 0, em_year: 2015, em_mark_grade: "A", pass_fail: 0, ...patch });

describe("the legacy list queries", () => {
  it("are SELECT-only and never read the salary", () => {
    for (const sql of ALL_LIST_QUERIES) {
      expect(() => assertSelectOnly(sql)).not.toThrow();
      expect(sql).not.toMatch(/salary/i);
    }
  });
});

describe("planQualifications", () => {
  it("keeps a year from 1950 to this year and drops others with an issue; an empty year is not an issue", () => {
    for (const year of [1949, 2027, 0]) {
      const plan = planQualifications([qual({ em_year: year })], 2026);
      expect(plan.qualifications[0].year).toBeNull();
      expect(codes(plan)).toContain("bad_year");
    }
    expect(planQualifications([qual({ em_year: 2026 })], 2026).qualifications[0].year).toBe(2026);
    const none = planQualifications([qual({ em_year: null })], 2026);
    expect(none.qualifications[0].year).toBeNull();
    expect(codes(none)).not.toContain("bad_year");
  });

  it("cuts the mark to 40 characters and maps pass_fail 0 / 1 / null", () => {
    expect(planQualifications([qual({ em_mark_grade: "x".repeat(41) })], 2026).qualifications[0].mark).toHaveLength(40);
    expect(planQualifications([qual({ pass_fail: 0 })], 2026).qualifications[0].passFail).toBe("PASS");
    expect(planQualifications([qual({ pass_fail: 1 })], 2026).qualifications[0].passFail).toBe("FAIL");
    expect(planQualifications([qual({ pass_fail: null })], 2026).qualifications[0].passFail).toBeNull();
  });

  it("keeps a course-less row (the loader decides) and drops a row with no education", () => {
    expect(planQualifications([qual({ em_course: 0 })], 2026).qualifications[0].courseLegacyId).toBeNull();
    const dropped = planQualifications([qual({ em_education: 0 })], 2026);
    expect(dropped.qualifications).toHaveLength(0);
    expect(codes(dropped)).toContain("no_education");
  });
});

describe("planRegistrations", () => {
  const reg = (patch = {}) => ({ em_reg_type: 2, em_reg_no: "KNC 123", exp_date: "2030-01-01", em_chellan: "CH1", chellan_exp_date: "2035-01-01", ...patch });

  it("a row with no registration number is not a registration", () => {
    expect(planRegistrations([reg({ em_reg_no: "  " })]).registrations).toHaveLength(0);
  });

  it("maps council, number, validity and renewal; a missing council stays empty with an issue", () => {
    const plan = planRegistrations([reg({ em_reg_type: 0 })]);
    expect(plan.registrations[0]).toMatchObject({ councilLegacyId: null, registrationNo: "KNC 123", validUntil: "2030-01-01", renewalChallanNo: "CH1", renewalValidUntil: "2035-01-01" });
    expect(codes(plan)).toContain("no_council");
  });

  it("the same council and number twice collapse to the row with the latest validity", () => {
    const plan = planRegistrations([reg({ exp_date: "2024-01-01" }), reg({ exp_date: "2030-01-01" }), reg({ em_reg_no: "OTHER 9" })]);
    expect(plan.registrations).toHaveLength(2);
    expect(plan.registrations.find((r) => r.registrationNo === "KNC 123").validUntil).toBe("2030-01-01");
  });
});

describe("planExperience", () => {
  const exp = (patch = {}) => ({ em_institution: "City Hospital", is_tmch: 0, em_designation: "Nurse", from_on: "2015-01-01", to_on: "2018-01-01", ...patch });

  it("reversed dates leave both empty with an issue; no dates load as they are", () => {
    const reversed = planExperience([exp({ from_on: "2020-05-01", to_on: "2019-01-01" })]);
    expect(reversed.experience[0]).toMatchObject({ fromOn: null, toOn: null });
    expect(codes(reversed)).toContain("reversed_dates");
    const none = planExperience([exp({ from_on: null, to_on: null })]);
    expect(none.experience).toHaveLength(1);
    expect(codes(none)).toEqual([]);
  });

  it("drops a row with no institution and maps is_tmch to own hospital", () => {
    const dropped = planExperience([exp({ em_institution: " " })]);
    expect(dropped.experience).toHaveLength(0);
    expect(codes(dropped)).toContain("no_institution");
    expect(planExperience([exp({ is_tmch: 1 })]).experience[0].isOwnHospital).toBe(true);
  });
});

describe("planRelatives", () => {
  const rel = (patch = {}) => ({ em_id: 1, relation_number: 1, mrd_number: "MRD1", patient_name: "A Person", patient_sex: "F", patient_age: 30, patient_address1: "Line 1", patient_address2: "Line 2", patient_mob: "9999999999", ...patch });

  it("maps the relation codes and flags an unknown one as Relative", () => {
    for (const [code, name] of [[1, "Spouse"], [2, "Father"], [3, "Mother"], [6, "Sibling"], [7, "Child"]]) expect(planRelatives([rel({ relation_number: code })]).relatives[0].relation).toBe(name);
    const unknown = planRelatives([rel({ relation_number: 9 })]);
    expect(unknown.relatives[0].relation).toBe("Relative");
    expect(codes(unknown)).toContain("unknown_relation");
  });

  it("maps sex, age, mobile and the joined address", () => {
    expect(planRelatives([rel({ patient_sex: "M" })]).relatives[0].sex).toBe("MALE");
    expect(planRelatives([rel({ patient_sex: "X" })]).relatives[0].sex).toBeNull();
    const bad = planRelatives([rel({ patient_age: 121, patient_mob: "1".repeat(21) })]);
    expect(bad.relatives[0]).toMatchObject({ approxAge: null, mobile: null, address: "Line 1, Line 2" });
    expect(codes(bad)).toEqual(expect.arrayContaining(["bad_age", "bad_mobile"]));
  });

  it("the same MRD twice keeps the first; a missing name or MRD drops the row", () => {
    const plan = planRelatives([rel(), rel({ patient_name: "Second" }), rel({ mrd_number: "" }), rel({ mrd_number: "M2", patient_name: "" })]);
    expect(plan.relatives).toHaveLength(1);
    expect(plan.relatives[0].name).toBe("A Person");
    expect(codes(plan)).toEqual(expect.arrayContaining(["duplicate_mrd", "no_mrd", "no_name"]));
  });
});

describe("mergeListPlans", () => {
  it("combines two legacy employees of one person and applies the duplicate rules across them", () => {
    const rel = { relation: "Spouse", name: "A", sex: null, approxAge: null, mobile: null, address: null, mrdNumber: "MRD1" };
    const a = { emId: 2, qualifications: [], registrations: [{ councilLegacyId: 2, registrationNo: "N1", validUntil: "2024-01-01", renewalChallanNo: null, renewalValidUntil: null }], experience: [], relatives: [rel], issues: [] };
    const b = { emId: 1, qualifications: [], registrations: [{ councilLegacyId: 2, registrationNo: "N1", validUntil: "2030-01-01", renewalChallanNo: null, renewalValidUntil: null }], experience: [], relatives: [{ ...rel, name: "B" }], issues: [] };
    const merged = mergeListPlans([a, b]);
    expect(merged.relatives).toHaveLength(1);
    expect(merged.relatives[0].name).toBe("B"); // the older em_id comes first
    expect(merged.registrations).toHaveLength(1);
    expect(merged.registrations[0].validUntil).toBe("2030-01-01");
  });
});

describe("buildListWrites", () => {
  const maps = {
    levelByLegacy: new Map([[3, 30], [5, 50], [8, 80], [9, 90]]),
    courseByLegacy: new Map([[11, 111]]),
    specializationByLegacy: new Map(), boardByLegacy: new Map(), universityByLegacy: new Map(),
    councilByLegacy: new Map([[2, 202]]),
    sslcCourseId: 501, nursingCourseId: 502, levelIds: { tenth: 50, nursing: 80 }, otherCouncilId: 999,
  };
  const empty = { qualifications: [], registrations: [], experience: [], relatives: [], issues: [] };
  const q = (patch = {}) => ({ educationLegacyId: 3, courseLegacyId: 11, specializationLegacyId: null, boardLegacyId: null, universityLegacyId: null, year: 2015, mark: "A", passFail: "PASS", ...patch });

  it("replaces legacy ids with CHAMS ids", () => {
    const out = buildListWrites({ ...empty, qualifications: [q()] }, maps);
    expect(out.qualifications[0]).toMatchObject({ education_level_id: 30, course_id: 111, year: 2015, pass_fail: "PASS" });
  });

  it("a course-less 10th row takes SSLC and a course-less nursing row takes B.Sc Nursing; any other is dropped", () => {
    const out = buildListWrites({ ...empty, qualifications: [q({ educationLegacyId: 5, courseLegacyId: null }), q({ educationLegacyId: 8, courseLegacyId: null }), q({ educationLegacyId: 9, courseLegacyId: null })] }, maps);
    expect(out.qualifications.map((r) => r.course_id)).toEqual([501, 502]);
    expect(out.issues.map((i) => i.code)).toContain("no_course");
  });

  it("an unknown level drops the row; an unknown optional master becomes empty with an issue", () => {
    const out = buildListWrites({ ...empty, qualifications: [q({ educationLegacyId: 77 }), q({ boardLegacyId: 4 })] }, maps);
    expect(out.qualifications).toHaveLength(1);
    expect(out.qualifications[0].board_id).toBeNull();
    expect(out.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["unmapped_level", "unmapped_board"]));
  });

  it("a registration without a known council goes under Other, or is dropped when there is none; two rows of Other with one number collapse", () => {
    const reg = (patch = {}) => ({ councilLegacyId: null, registrationNo: "N1", validUntil: null, renewalChallanNo: null, renewalValidUntil: null, ...patch });
    const out = buildListWrites({ ...empty, registrations: [reg(), reg({ councilLegacyId: 99 }), reg({ councilLegacyId: 2, registrationNo: "N2" })] }, maps);
    expect(out.registrations.map((r) => r.registration_council_id).sort()).toEqual([202, 999]);
    expect(out.issues.map((i) => i.code)).toContain("council_assumed_other");
    const none = buildListWrites({ ...empty, registrations: [reg()] }, { ...maps, otherCouncilId: null });
    expect(none.registrations).toHaveLength(0);
    expect(none.issues.map((i) => i.code)).toContain("no_council");
  });

  it("computes total_years from the dates like the app and caps each section at 100 rows", () => {
    const out = buildListWrites({ ...empty, experience: [{ institution: "X", isOwnHospital: false, designation: null, fromOn: "2020-01-01", toOn: "2022-07-01" }] }, maps);
    expect(out.experience[0].total_years).toBe(2.5);
    const many = Array.from({ length: MAX_ROWS + 5 }, (_, i) => ({ relation: "Spouse", name: `N${i}`, sex: null, approxAge: null, mobile: null, address: null, mrdNumber: `M${i}` }));
    const capped = buildListWrites({ ...empty, relatives: many }, maps);
    expect(capped.relatives).toHaveLength(MAX_ROWS);
    expect(capped.issues.map((i) => i.code)).toContain("over_limit_relatives");
  });
});
