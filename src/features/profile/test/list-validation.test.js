import { describe, expect, it } from "vitest";
import { campusToday } from "@/features/employee/rules/termRules";
import { ageFromDob, isExpired, totalYears } from "@/features/profile/lib/list-rules";
import {
  experienceSchema,
  experienceUpdateSchema,
  qualificationSchema,
  registrationSchema,
  relativeSchema,
  relativeUpdateSchema,
  rowIdSchema,
  rowRefSchema,
} from "@/features/profile/validations/list-validation";

const T1 = "2026-11-20T09:00:00.000Z";
const issue = (result) => result.error.issues.map((item) => `${item.path.join(".")}: ${item.message}`);
const YEAR = Number(campusToday().slice(0, 4));

// ---------- Relatives ----------

const relative = (patch = {}) => ({ relation: "Mother", name: "Lakshmi", sex: "", dateOfBirth: "", approxAge: "", mobile: "", address: "", mrdNumber: "mrd-123", ...patch });

describe("relativeSchema", () => {
  it("accepts the minimum (relation, name, MRD number) and turns blanks into null; the MRD number is upper-cased", () => {
    expect(relativeSchema.parse(relative())).toEqual({
      relation: "Mother", name: "Lakshmi", sex: null, dateOfBirth: null, approxAge: null, mobile: null, address: null, mrdNumber: "MRD-123",
    });
  });

  it.each(["", "  ", undefined, null])("requires the MRD number (%j)", (mrdNumber) => {
    expect(issue(relativeSchema.safeParse(relative({ mrdNumber })))).toContain("mrdNumber: Enter the MRD number.");
  });

  it.each(["ab", "MRD 123", "MRD#1", "A".repeat(31)])("refuses the MRD number %j", (mrdNumber) => {
    expect(relativeSchema.safeParse(relative({ mrdNumber })).success).toBe(false);
  });
  it.each(["abc", "MRD/2020-1", "A".repeat(30)])("accepts the MRD number %j", (mrdNumber) => {
    expect(relativeSchema.safeParse(relative({ mrdNumber })).success).toBe(true);
  });

  it("requires a relation and a name", () => {
    const result = relativeSchema.safeParse(relative({ relation: "", name: " " }));
    expect(issue(result)).toEqual(expect.arrayContaining(["relation: Enter the relation.", "name: Enter the name."]));
  });

  it("date of birth: a real day, not before 1900, not in the future", () => {
    expect(relativeSchema.safeParse(relative({ dateOfBirth: "1900-01-01" })).success).toBe(true);
    expect(relativeSchema.safeParse(relative({ dateOfBirth: campusToday() })).success).toBe(true);
    expect(issue(relativeSchema.safeParse(relative({ dateOfBirth: "1899-12-31" })))).toContain("dateOfBirth: The date of birth cannot be before 1 January 1900.");
    expect(issue(relativeSchema.safeParse(relative({ dateOfBirth: "2999-01-01" })))).toContain("dateOfBirth: The date of birth cannot be in the future.");
    expect(issue(relativeSchema.safeParse(relative({ dateOfBirth: "2021-02-30" })))).toContain("dateOfBirth: Enter a real date.");
  });

  it("approximate age: 0 and 120 are accepted, 121 and -1 refused", () => {
    expect(relativeSchema.parse(relative({ approxAge: 0 })).approxAge).toBe(0);
    expect(relativeSchema.parse(relative({ approxAge: "120" })).approxAge).toBe(120);
    expect(issue(relativeSchema.safeParse(relative({ approxAge: 121 })))).toContain("approxAge: The age cannot be more than 120.");
    expect(relativeSchema.safeParse(relative({ approxAge: -1 })).success).toBe(false);
    expect(relativeSchema.safeParse(relative({ approxAge: 2.5 })).success).toBe(false);
  });

  it("a date of birth OR an approximate age, one of them or neither - never both", () => {
    expect(relativeSchema.safeParse(relative({ dateOfBirth: "1960-03-04" })).success).toBe(true);
    expect(relativeSchema.safeParse(relative({ approxAge: 60 })).success).toBe(true);
    expect(issue(relativeSchema.safeParse(relative({ dateOfBirth: "1960-03-04", approxAge: 60 })))).toContain("approxAge: Enter the date of birth or an approximate age, not both.");
  });

  it("mobile uses the same rule as the contact section; sex must be on the list", () => {
    expect(relativeSchema.safeParse(relative({ mobile: "abc" })).success).toBe(false);
    expect(relativeSchema.safeParse(relative({ mobile: "+91 98470 12345" })).success).toBe(true);
    expect(relativeSchema.safeParse(relative({ sex: "MALE" })).success).toBe(true);
    expect(relativeSchema.safeParse(relative({ sex: "robot" })).success).toBe(false);
  });

  it("the update schema also needs the row's token", () => {
    expect(relativeUpdateSchema.safeParse(relative()).success).toBe(false);
    expect(relativeUpdateSchema.safeParse(relative({ expectedUpdatedAt: T1 })).success).toBe(true);
    expect(relativeUpdateSchema.safeParse(relative({ expectedUpdatedAt: "yesterday" })).success).toBe(false);
  });

  it("drops an unknown key such as mrdVerified (nothing in this slice may set it)", () => {
    expect(relativeSchema.parse({ ...relative(), mrdVerified: true })).not.toHaveProperty("mrdVerified");
  });
});

describe("row ids and references", () => {
  it.each(["5abc", "0", 0, -1, 2.5, "", null, undefined, Number.NaN])("refuses the row id %j", (value) => {
    expect(rowIdSchema.safeParse(value).success).toBe(false);
  });
  it("accepts '12' and 12 as 12", () => {
    expect(rowIdSchema.parse("12")).toBe(12);
    expect(rowIdSchema.parse(12)).toBe(12);
  });
  it("a remove / restore call carries the token", () => {
    expect(rowRefSchema.safeParse({}).success).toBe(false);
    expect(rowRefSchema.parse({ expectedUpdatedAt: T1 })).toEqual({ expectedUpdatedAt: T1 });
  });
});

describe("ageFromDob", () => {
  it("counts whole years and handles a birthday not yet reached", () => {
    expect(ageFromDob("1990-05-17", "2026-05-16")).toBe(35);
    expect(ageFromDob("1990-05-17", "2026-05-17")).toBe(36);
    expect(ageFromDob(null, "2026-05-17")).toBeNull();
    expect(ageFromDob("2030-01-01", "2026-05-17")).toBeNull();
  });
});

// ---------- Qualifications ----------

const qualification = (patch = {}) => ({ educationLevelId: "2", courseId: 5, specializationId: "", boardId: "", universityId: "", year: "", markOrGrade: "", passFail: "", ...patch });

describe("qualificationSchema", () => {
  it("level and course are required; the rest are optional and blank means null", () => {
    expect(qualificationSchema.parse(qualification())).toEqual({
      educationLevelId: 2, courseId: 5, specializationId: null, boardId: null, universityId: null, year: null, markOrGrade: null, passFail: null,
    });
    const result = qualificationSchema.safeParse(qualification({ educationLevelId: "", courseId: "" }));
    expect(issue(result)).toEqual(expect.arrayContaining(["educationLevelId: Choose an education level.", "courseId: Choose a course."]));
  });

  it(`year: 1950 and ${YEAR + 1} accepted, 1949 and ${YEAR + 2} refused`, () => {
    expect(qualificationSchema.parse(qualification({ year: 1950 })).year).toBe(1950);
    expect(qualificationSchema.parse(qualification({ year: YEAR + 1 })).year).toBe(YEAR + 1);
    expect(issue(qualificationSchema.safeParse(qualification({ year: 1949 })))).toContain("year: The year cannot be before 1950.");
    expect(issue(qualificationSchema.safeParse(qualification({ year: YEAR + 2 })))).toContain("year: The year is too far in the future.");
    expect(qualificationSchema.safeParse(qualification({ year: 2010.5 })).success).toBe(false);
  });

  it("pass / fail must be on the list", () => {
    expect(qualificationSchema.parse(qualification({ passFail: "PASS" })).passFail).toBe("PASS");
    expect(qualificationSchema.safeParse(qualification({ passFail: "MAYBE" })).success).toBe(false);
  });
});

// ---------- Registrations ----------

const registration = (patch = {}) => ({ registrationCouncilId: "3", registrationNo: " KNC-123 ", validUntil: "", renewalChallanNo: "", renewalValidUntil: "", ...patch });

describe("registrationSchema", () => {
  it("council and number are required; blank dates are null", () => {
    expect(registrationSchema.parse(registration())).toEqual({ registrationCouncilId: 3, registrationNo: "KNC-123", validUntil: null, renewalChallanNo: null, renewalValidUntil: null });
    const result = registrationSchema.safeParse(registration({ registrationCouncilId: "", registrationNo: " " }));
    expect(issue(result)).toEqual(expect.arrayContaining(["registrationCouncilId: Choose a registration council.", "registrationNo: Enter the registration number."]));
  });

  it("validUntil and renewalValidUntil: 1950-01-01 accepted, 1949-12-31 refused, a past date is fine (it is shown as Expired)", () => {
    expect(registrationSchema.safeParse(registration({ validUntil: "1950-01-01" })).success).toBe(true);
    expect(registrationSchema.safeParse(registration({ validUntil: "2001-01-01" })).success).toBe(true);
    expect(issue(registrationSchema.safeParse(registration({ validUntil: "1949-12-31" })))).toContain("validUntil: The date cannot be before 1950.");
    expect(issue(registrationSchema.safeParse(registration({ renewalValidUntil: "1949-12-31" })))).toContain("renewalValidUntil: The date cannot be before 1950.");
    expect(registrationSchema.safeParse(registration({ validUntil: "2026-02-30" })).success).toBe(false);
  });
});

describe("isExpired", () => {
  it("is true only when the validity ended before today", () => {
    expect(isExpired("2026-11-21", "2026-11-22")).toBe(true);
    expect(isExpired("2026-11-22", "2026-11-22")).toBe(false);
    expect(isExpired("2027-01-01", "2026-11-22")).toBe(false);
    expect(isExpired(null, "2026-11-22")).toBe(false);
  });
});

// ---------- Experience ----------

const experience = (patch = {}) => ({ institution: "City Hospital", isOwnHospital: false, designation: "", fromOn: "", toOn: "", ...patch });

describe("experienceSchema", () => {
  it("only the institution is required; dates are optional and 'present' has no end date", () => {
    expect(experienceSchema.parse(experience())).toEqual({ institution: "City Hospital", isOwnHospital: false, designation: null, fromOn: null, toOn: null });
    expect(experienceSchema.safeParse(experience({ fromOn: "2020-01-01" })).success).toBe(true);
    expect(issue(experienceSchema.safeParse(experience({ institution: " " })))).toContain("institution: Enter the institution.");
  });

  it("a start date after the end date is refused; equal dates are accepted", () => {
    expect(issue(experienceSchema.safeParse(experience({ fromOn: "2021-07-01", toOn: "2020-01-01" })))).toContain("toOn: The end date cannot be before the start date.");
    expect(experienceSchema.safeParse(experience({ fromOn: "2020-01-01", toOn: "2020-01-01" })).success).toBe(true);
    expect(experienceUpdateSchema.safeParse({ ...experience({ fromOn: "2021-07-01", toOn: "2020-01-01" }), expectedUpdatedAt: T1 }).success).toBe(false);
  });

  it("drops an unknown salary key: there is no previous-salary field anywhere (owner decision)", () => {
    const parsed = experienceSchema.parse({ ...experience(), salary: 90000, previousSalary: 1, totalYears: 99 });
    expect(parsed).not.toHaveProperty("salary");
    expect(parsed).not.toHaveProperty("previousSalary");
    expect(parsed).not.toHaveProperty("totalYears"); // derived on the server, never accepted from the client
  });
});

describe("totalYears", () => {
  it("is derived to one decimal from the two dates", () => {
    expect(totalYears("2020-01-01", "2021-07-01")).toBe(1.5);
    expect(totalYears("2020-01-01", "2020-01-01")).toBe(0);
    expect(totalYears("2010-01-01", "2020-01-01")).toBe(10);
  });
  it("is null when a date is missing or the order is wrong", () => {
    expect(totalYears(null, "2020-01-01")).toBeNull();
    expect(totalYears("2020-01-01", null)).toBeNull();
    expect(totalYears("2021-01-01", "2020-01-01")).toBeNull();
  });
});
