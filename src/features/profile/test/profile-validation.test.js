import { describe, expect, it } from "vitest";
import { addDays, campusToday } from "@/features/employee/rules/termRules";
import { personIdSchema, saveContactSchema, saveLanguagesSchema, savePersonalSchema, saveVerificationSchema } from "@/features/profile/validations/profile-validation";

const personal = (patch = {}) => ({ dateOfBirth: "1990-05-17", gender: "FEMALE", maritalStatus: "MARRIED", spouseOrGuardian: "Ravi Nair", bloodGroupId: "2", religionId: "", nationalityId: 1, noticePeriodDays: "30", remarks: "", expectedUpdatedAt: "", ...patch });
const contact = (patch = {}) => ({ mobileNo: "+91 98470 12345", email: "asha@example.com", phone: "", permanent: null, present: null, sameAsPermanent: false, expectedUpdatedAt: null, ...patch });
const address = (patch = {}) => ({ line1: "12 Lake View", line2: "", pincode: "682001", stateId: 1, districtId: 2, localityId: 3, ...patch });
const messages = (result) => result.error.issues.map((issue) => issue.message);

describe("savePersonalSchema", () => {
  it("accepts a full form and turns blanks into null and text ids into numbers", () => {
    const parsed = savePersonalSchema.parse(personal());
    expect(parsed).toMatchObject({ dateOfBirth: "1990-05-17", bloodGroupId: 2, religionId: null, nationalityId: 1, noticePeriodDays: 30, remarks: null, expectedUpdatedAt: null });
  });

  it("accepts an empty profile (every field is optional)", () => {
    const parsed = savePersonalSchema.parse({});
    expect(parsed).toMatchObject({ dateOfBirth: null, gender: null, maritalStatus: null, noticePeriodDays: null, expectedUpdatedAt: null });
  });

  it("date of birth: 1 January 1900 and today are accepted", () => {
    expect(savePersonalSchema.safeParse(personal({ dateOfBirth: "1900-01-01" })).success).toBe(true);
    expect(savePersonalSchema.safeParse(personal({ dateOfBirth: campusToday() })).success).toBe(true);
  });

  it("date of birth: 1899-12-31 and tomorrow are refused with plain messages", () => {
    const early = savePersonalSchema.safeParse(personal({ dateOfBirth: "1899-12-31" }));
    expect(early.success).toBe(false);
    expect(messages(early)).toContain("The date of birth cannot be before 1 January 1900.");
    const late = savePersonalSchema.safeParse(personal({ dateOfBirth: addDays(campusToday(), 1) }));
    expect(late.success).toBe(false);
    expect(messages(late)).toContain("The date of birth cannot be in the future.");
  });

  it("date of birth: not a real date is refused", () => {
    expect(savePersonalSchema.safeParse(personal({ dateOfBirth: "1990-02-30" })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ dateOfBirth: "17/05/1990" })).success).toBe(false);
  });

  it("notice period: 0 and 365 are accepted, -1 and 366 and 1.5 are refused", () => {
    expect(savePersonalSchema.parse(personal({ noticePeriodDays: 0 })).noticePeriodDays).toBe(0);
    expect(savePersonalSchema.parse(personal({ noticePeriodDays: "365" })).noticePeriodDays).toBe(365);
    expect(savePersonalSchema.safeParse(personal({ noticePeriodDays: -1 })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ noticePeriodDays: 366 })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ noticePeriodDays: 1.5 })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ noticePeriodDays: "abc" })).success).toBe(false);
  });

  it("remarks: 500 characters accepted, 501 refused; spouse / guardian 150 accepted, 151 refused", () => {
    expect(savePersonalSchema.safeParse(personal({ remarks: "x".repeat(500) })).success).toBe(true);
    const long = savePersonalSchema.safeParse(personal({ remarks: "x".repeat(501) }));
    expect(long.success).toBe(false);
    expect(messages(long)).toContain("Remarks can have at most 500 characters.");
    expect(savePersonalSchema.safeParse(personal({ spouseOrGuardian: "n".repeat(150) })).success).toBe(true);
    expect(savePersonalSchema.safeParse(personal({ spouseOrGuardian: "n".repeat(151) })).success).toBe(false);
  });

  it("gender and marital status must be from the lists (blank is allowed)", () => {
    expect(savePersonalSchema.safeParse(personal({ gender: "ROBOT" })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ maritalStatus: "ENGAGED" })).success).toBe(false);
    expect(savePersonalSchema.parse(personal({ gender: "", maritalStatus: "" })).gender).toBeNull();
  });

  it("a master id must be a positive whole number", () => {
    expect(savePersonalSchema.safeParse(personal({ bloodGroupId: 0 })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ bloodGroupId: "x" })).success).toBe(false);
  });

  it("the lock token is an ISO time with milliseconds, or blank", () => {
    expect(savePersonalSchema.parse(personal({ expectedUpdatedAt: "2026-11-22T10:15:30.123Z" })).expectedUpdatedAt).toBe("2026-11-22T10:15:30.123Z");
    expect(savePersonalSchema.safeParse(personal({ expectedUpdatedAt: "yesterday" })).success).toBe(false);
    expect(savePersonalSchema.safeParse(personal({ expectedUpdatedAt: "2026-11-22T10:15:30Z" })).success).toBe(false);
  });
});

describe("saveContactSchema", () => {
  it("accepts a mobile number, an e-mail and a 6-digit pincode; blank phone becomes null", () => {
    const parsed = saveContactSchema.parse(contact({ permanent: address() }));
    expect(parsed).toMatchObject({ mobileNo: "+91 98470 12345", email: "asha@example.com", phone: null, sameAsPermanent: false });
    expect(parsed.permanent).toMatchObject({ line1: "12 Lake View", line2: null, pincode: "682001", stateId: 1, districtId: 2, localityId: 3 });
    expect(parsed.present).toBeNull();
  });

  it("blank mobile and e-mail are accepted as null", () => {
    expect(saveContactSchema.parse(contact({ mobileNo: "", email: "" }))).toMatchObject({ mobileNo: null, email: null });
  });

  it("refuses a mobile number with letters or too few digits", () => {
    expect(saveContactSchema.safeParse(contact({ mobileNo: "98ab" })).success).toBe(false);
    expect(saveContactSchema.safeParse(contact({ mobileNo: "123456" })).success).toBe(false);
    expect(saveContactSchema.safeParse(contact({ mobileNo: "1".repeat(21) })).success).toBe(false);
    expect(messages(saveContactSchema.safeParse(contact({ mobileNo: "abc" })))).toContain("Enter a valid mobile number.");
  });

  it("mobile and phone fit the VARCHAR(20) columns: 20 characters accepted, '+' and 20 digits (21 characters) refused", () => {
    expect(saveContactSchema.safeParse(contact({ mobileNo: `+${"1".repeat(19)}` })).success).toBe(true);
    const mobile = saveContactSchema.safeParse(contact({ mobileNo: `+${"1".repeat(20)}` }));
    expect(mobile.success).toBe(false);
    expect(messages(mobile)).toContain("Enter a valid mobile number.");
    expect(saveContactSchema.safeParse(contact({ phone: `+${"1".repeat(19)}` })).success).toBe(true);
    const phone = saveContactSchema.safeParse(contact({ phone: `+${"1".repeat(20)}` }));
    expect(phone.success).toBe(false);
    expect(messages(phone)).toContain("Enter a valid phone number.");
  });

  it("refuses an invalid e-mail and one longer than 190 characters", () => {
    expect(saveContactSchema.safeParse(contact({ email: "not-an-email" })).success).toBe(false);
    expect(saveContactSchema.safeParse(contact({ email: `${"a".repeat(185)}@x.com` })).success).toBe(false);
  });

  it("pincode: 6 digits accepted, '6820a1', 5 digits and 7 digits refused, blank allowed", () => {
    expect(saveContactSchema.safeParse(contact({ permanent: address({ pincode: "682001" }) })).success).toBe(true);
    const letters = saveContactSchema.safeParse(contact({ permanent: address({ pincode: "6820a1" }) }));
    expect(letters.success).toBe(false);
    expect(messages(letters)).toContain("Enter a 6-digit PIN code.");
    expect(saveContactSchema.safeParse(contact({ permanent: address({ pincode: "68200" }) })).success).toBe(false);
    expect(saveContactSchema.safeParse(contact({ permanent: address({ pincode: "6820011" }) })).success).toBe(false);
    expect(saveContactSchema.parse(contact({ permanent: address({ pincode: "" }) })).permanent.pincode).toBeNull();
  });

  it("an address with every field blank means 'no change' (null); one with a field but no line 1 is refused", () => {
    const blank = { line1: "", line2: "", pincode: "", stateId: "", districtId: "", localityId: "" };
    expect(saveContactSchema.parse(contact({ permanent: blank })).permanent).toBeNull();
    const noLine = saveContactSchema.safeParse(contact({ permanent: address({ line1: "" }) }));
    expect(noLine.success).toBe(false);
    expect(messages(noLine)).toContain("Enter address line 1.");
  });

  it("address lines are limited to 150 characters", () => {
    expect(saveContactSchema.safeParse(contact({ permanent: address({ line1: "a".repeat(151) }) })).success).toBe(false);
    expect(saveContactSchema.safeParse(contact({ permanent: address({ line2: "a".repeat(151) }) })).success).toBe(false);
  });

  it("sameAsPermanent accepts a boolean or the strings the browser sends", () => {
    expect(saveContactSchema.parse(contact({ sameAsPermanent: true })).sameAsPermanent).toBe(true);
    expect(saveContactSchema.parse(contact({ sameAsPermanent: "false" })).sameAsPermanent).toBe(false);
  });
});

describe("saveLanguagesSchema", () => {
  const row = (patch = {}) => ({ code: "ENGLISH", otherName: "", canRead: true, canWrite: false, canSpeak: true, ...patch });

  it("accepts known languages", () => {
    const parsed = saveLanguagesSchema.parse({ languages: [row(), row({ code: "MALAYALAM", canWrite: true })], expectedUpdatedAt: null });
    expect(parsed.languages).toHaveLength(2);
    expect(parsed.languages[0]).toMatchObject({ code: "ENGLISH", otherName: null, canRead: true, canWrite: false, canSpeak: true });
  });

  it("accepts an empty list (the person knows none)", () => {
    expect(saveLanguagesSchema.parse({ languages: [] }).languages).toEqual([]);
  });

  it("refuses a code that is not in the list", () => {
    expect(saveLanguagesSchema.safeParse({ languages: [row({ code: "KLINGON" })] }).success).toBe(false);
  });

  it("OTHER without a name is refused, with a name (60 characters at most) accepted", () => {
    const missing = saveLanguagesSchema.safeParse({ languages: [row({ code: "OTHER", otherName: "" })] });
    expect(missing.success).toBe(false);
    expect(messages(missing)).toContain("Enter the name of the language.");
    expect(saveLanguagesSchema.safeParse({ languages: [row({ code: "OTHER", otherName: "Konkani" })] }).success).toBe(true);
    expect(saveLanguagesSchema.safeParse({ languages: [row({ code: "OTHER", otherName: "k".repeat(61) })] }).success).toBe(false);
  });

  it("refuses the same language twice", () => {
    expect(saveLanguagesSchema.safeParse({ languages: [row(), row()] }).success).toBe(false);
  });
});

describe("saveVerificationSchema", () => {
  const verification = (patch = {}) => ({ required: true, status: "PENDING", remarks: "", secondLevelRequired: false, secondLevelStatus: "", secondLevelRemarks: "", expectedUpdatedAt: null, ...patch });

  it("accepts the statuses and turns blanks into null", () => {
    expect(saveVerificationSchema.parse(verification())).toMatchObject({ required: true, status: "PENDING", remarks: null, secondLevelRequired: false, secondLevelStatus: null });
    expect(saveVerificationSchema.parse(verification({ status: "VERIFIED", secondLevelStatus: "FAILED" }))).toMatchObject({ status: "VERIFIED", secondLevelStatus: "FAILED" });
  });

  it("refuses an unknown status", () => {
    expect(saveVerificationSchema.safeParse(verification({ status: "DONE" })).success).toBe(false);
    expect(saveVerificationSchema.safeParse(verification({ secondLevelStatus: "DONE" })).success).toBe(false);
  });

  it("limits remarks to 500 characters", () => {
    expect(saveVerificationSchema.safeParse(verification({ remarks: "r".repeat(501) })).success).toBe(false);
    expect(saveVerificationSchema.safeParse(verification({ secondLevelRemarks: "r".repeat(501) })).success).toBe(false);
  });
});

describe("personIdSchema", () => {
  it("accepts a positive whole number, as a number or as digits", () => {
    expect(personIdSchema.parse(70)).toBe(70);
    expect(personIdSchema.parse("70")).toBe(70);
    expect(personIdSchema.parse(" 70 ")).toBe(70);
  });

  it("refuses everything else with a plain message (never NaN)", () => {
    for (const bad of ["5abc", "abc", "", "0", 0, -3, 1.5, "1.5", "-4", null, undefined, true, Number.NaN, Infinity]) {
      const result = personIdSchema.safeParse(bad);
      expect(result.success).toBe(false);
    }
    expect(messages(personIdSchema.safeParse("5abc"))).toEqual(["Choose a valid person."]);
  });
});
