import { describe, expect, it } from "vitest";
import { ageInYears, cleanName, estimatedDobFromAge, isPlausibleDob, isValidMobile, nameTokens, normalizeMobile, normalizeName } from "../rules/patient-normalize";
import { MATCH, classifyCandidate, compareNames, findDuplicates } from "../rules/duplicate-rules";

describe("normalizeMobile", () => {
  it("keeps 10 digits and removes spaces, dashes and brackets", () => {
    expect(normalizeMobile("98470 12345")).toBe("9847012345");
    expect(normalizeMobile("(984) 701-2345")).toBe("9847012345");
  });

  it("drops +91, 91 and a leading 0", () => {
    expect(normalizeMobile("+91 98470 12345")).toBe("9847012345");
    expect(normalizeMobile("919847012345")).toBe("9847012345");
    expect(normalizeMobile("09847012345")).toBe("9847012345");
  });

  it("returns the plain digits of anything else so validation can refuse it", () => {
    expect(normalizeMobile("12345")).toBe("12345");
    expect(isValidMobile("12345")).toBe(false);
    expect(isValidMobile("9847012345")).toBe(true);
    expect(isValidMobile(null)).toBe(false);
  });
});

describe("names", () => {
  it("cleans spaces for display", () => {
    expect(cleanName("  Ajith   Arjun ")).toBe("Ajith Arjun");
  });

  it("normalizes case, dots and commas for comparison", () => {
    expect(normalizeName("K. R. Nair,")).toBe("k r nair");
    expect(nameTokens("Ajith-Arjun  K")).toEqual(["ajith", "arjun", "k"]);
  });

  it("keeps the letters and vowel signs of other scripts", () => {
    expect(nameTokens("അജിത് അർജുൻ")).toHaveLength(2);
  });
});

describe("age and birth date", () => {
  const today = new Date("2026-11-28T00:00:00Z");

  it("counts whole years, not yet reaching the birthday this year", () => {
    expect(ageInYears("2000-11-28", today)).toBe(26);
    expect(ageInYears("2000-11-29", today)).toBe(25);
  });

  it("estimates 1 January of the birth year from an age", () => {
    expect(estimatedDobFromAge(30, today)).toBe("1996-01-01");
  });

  it("refuses a future date and one more than 120 years back", () => {
    expect(isPlausibleDob("2027-01-01", today)).toBe(false);
    expect(isPlausibleDob("1900-01-01", today)).toBe(false);
    expect(isPlausibleDob("1990-05-05", today)).toBe(true);
    expect(isPlausibleDob("not a date", today)).toBe(false);
  });
});

describe("compareNames", () => {
  it("is SAME for the same words in any order, any case", () => {
    expect(compareNames("Ajith Arjun", "ARJUN ajith")).toBe("SAME");
  });

  it("is SIMILAR when the shorter name is inside the longer, or one typing slip apart", () => {
    expect(compareNames("Ajith Arjun", "Ajith Arjun K")).toBe("SIMILAR");
    expect(compareNames("Rajeev Kumar", "Rajeeve Kumar")).toBe("SIMILAR");
  });

  it("is DIFFERENT for other names, and one word alone is not enough to be similar", () => {
    expect(compareNames("Ajith Arjun", "Biju Thomas")).toBe("DIFFERENT");
    expect(compareNames("Ajith", "Ajith Arjun")).toBe("DIFFERENT");
    expect(compareNames("", "Ajith")).toBe("DIFFERENT");
  });
});

describe("classifyCandidate", () => {
  const input = { fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05", dobIsEstimated: false };
  const candidate = (patch = {}) => ({ fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05", dobIsEstimated: false, registeredAt: "2026-01-01T00:00:00Z", ...patch });

  it("is STRONG for the same mobile and the same or a similar name", () => {
    expect(classifyCandidate(input, candidate())).toMatchObject({ level: MATCH.STRONG });
    expect(classifyCandidate(input, candidate({ fullName: "Ajith Arjun K", dateOfBirth: "1985-01-01" }))).toMatchObject({ level: MATCH.STRONG });
  });

  it("is only POSSIBLE for the same mobile with a different name (a family may share a phone)", () => {
    expect(classifyCandidate(input, candidate({ fullName: "Meera Arjun" }))).toEqual({ level: MATCH.POSSIBLE, reasons: ["SHARED_MOBILE"] });
  });

  it("is POSSIBLE for the same name and birth date on another mobile", () => {
    expect(classifyCandidate(input, candidate({ mobileNo: "9000000000" }))).toMatchObject({ level: MATCH.POSSIBLE, reasons: ["SAME_NAME", "SAME_DOB"] });
  });

  it("does not trust an estimated birth date", () => {
    expect(classifyCandidate({ ...input, dobIsEstimated: true }, candidate({ mobileNo: "9000000000" }))).toBeNull();
    expect(classifyCandidate(input, candidate({ mobileNo: "9000000000", dobIsEstimated: true }))).toBeNull();
  });

  it("is not a duplicate when nothing matches", () => {
    expect(classifyCandidate(input, candidate({ fullName: "Biju Thomas", mobileNo: "9000000000", dateOfBirth: "1970-01-01" }))).toBeNull();
  });
});

describe("findDuplicates", () => {
  const input = { fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05", dobIsEstimated: false };
  const row = (id, patch) => ({ id, fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05", dobIsEstimated: false, registeredAt: `2026-0${id}-01T00:00:00Z`, ...patch });

  it("lists strong matches before possible ones, newest first, and drops non-matches", () => {
    const found = findDuplicates(input, [
      row(1, { fullName: "Meera Arjun" }),
      row(2),
      row(3, { fullName: "Biju", mobileNo: "9000000000", dateOfBirth: "1970-01-01" }),
      row(4),
    ]);
    expect(found.map((f) => [f.patient.id, f.level])).toEqual([[4, "STRONG"], [2, "STRONG"], [1, "POSSIBLE"]]);
  });

  it("returns at most the limit", () => {
    const many = Array.from({ length: 5 }, (_, i) => row(i + 1));
    expect(findDuplicates(input, many, 3)).toHaveLength(3);
  });
});
