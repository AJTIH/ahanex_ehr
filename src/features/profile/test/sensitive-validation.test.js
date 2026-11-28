import { describe, expect, it } from "vitest";
import {
  AADHAAR_MESSAGE,
  ACCOUNT_MESSAGE,
  IFSC_MESSAGE,
  LWF_MESSAGE,
  NPS_MESSAGE,
  PAN_MESSAGE,
  PF_MESSAGE,
  PASSPORT_MESSAGE,
  UAN_MESSAGE,
  aadhaarField,
  accountNoField,
  esiNoField,
  ifscField,
  licenceField,
  lwfNoField,
  npsNoField,
  panField,
  passportField,
  pfNoField,
  saveBankSchema,
  saveStatutorySchema,
  uanField,
} from "@/features/profile/validations/sensitive-validation";

// Formats from doc/plan/plan-profile-3-sensitive.md "Global Constraints"; every refusal is checked for NOT repeating the value.
const ok = (schema, value) => schema.parse(value);
function refused(schema, value, message) {
  const result = schema.safeParse(value);
  expect(result.success).toBe(false);
  if (message) expect(result.error.issues[0].message).toBe(message);
  // The value never reaches an issue, the error message or anything else serialised from the error.
  // (a value of one or two punctuation characters such as "-" or "/" legitimately appears in the static message and pattern)
  if (typeof value === "string" && value.trim().length >= 3) {
    const text = JSON.stringify(result.error.issues) + String(result.error.message);
    expect(text).not.toContain(value.trim());
  }
}

describe("keep / clear / replace", () => {
  it("undefined keeps (stays undefined), blank clears (null), a value replaces", () => {
    for (const schema of [panField, aadhaarField, passportField, licenceField, pfNoField, uanField, esiNoField, npsNoField, lwfNoField, accountNoField, ifscField]) {
      expect(schema.parse(undefined)).toBeUndefined();
      expect(schema.parse("")).toBeNull();
      expect(schema.parse("   ")).toBeNull();
      expect(schema.parse(null)).toBeNull();
    }
    expect(ok(panField, "ABCDE1234F")).toBe("ABCDE1234F");
  });

  it("a key left out of the object is absent from the result (keep), an empty string is null (clear)", () => {
    const data = saveStatutorySchema.parse({ aadhaar: "", expectedUpdatedAt: null });
    expect("pan" in data ? data.pan : undefined).toBeUndefined();
    expect(data.aadhaar).toBeNull();
    expect(data.pfStatus).toBeUndefined();
  });

  it("a non-string value is refused, never coerced", () => {
    refused(aadhaarField, 234567890123, AADHAAR_MESSAGE);
    refused(panField, { value: "ABCDE1234F" }, PAN_MESSAGE);
  });
});

describe("PAN", () => {
  it("accepts ABCDE1234F, lower case and with spaces / hyphens (normalised)", () => {
    expect(ok(panField, "ABCDE1234F")).toBe("ABCDE1234F");
    expect(ok(panField, " abcde 1234-f ")).toBe("ABCDE1234F");
  });
  it("refuses ABCDE12345 and other shapes, without the value in the message", () => {
    for (const bad of ["ABCDE12345", "ABCD1234F", "ABCDE1234FG", "12345ABCDE", "ABCDE123$F"]) refused(panField, bad, PAN_MESSAGE);
  });
});

describe("Aadhaar", () => {
  it("accepts 2345 6789 0123 (spaces allowed) and 12 plain digits", () => {
    expect(ok(aadhaarField, "2345 6789 0123")).toBe("234567890123");
    expect(ok(aadhaarField, "987654321098")).toBe("987654321098");
  });
  it("refuses a number starting with 0 or 1, and the wrong length or non-digits", () => {
    for (const bad of ["0123 4567 8901", "1234 5678 9012", "23456789012", "2345678901234", "2345678901AB"]) refused(aadhaarField, bad, AADHAAR_MESSAGE);
  });
});

describe("passport", () => {
  it("accepts one letter and seven digits (upper-cased)", () => {
    expect(ok(passportField, "j1234567")).toBe("J1234567");
  });
  it("refuses other shapes", () => {
    for (const bad of ["12345678", "JJ123456", "J123456", "J12345678"]) refused(passportField, bad, PASSPORT_MESSAGE);
  });
});

describe("licence, PF, ESI (<= 30 letters, digits, / -), NPS / LWF (<= 30)", () => {
  it("accepts typical numbers", () => {
    expect(ok(licenceField, "kl01 20110012345")).toBe("KL0120110012345");
    expect(ok(pfNoField, "KR/KCH/12345/000/0001234")).toBe("KR/KCH/12345/000/0001234");
    expect(ok(esiNoField, "31-00-123456-000-0001")).toBe("31-00-123456-000-0001");
    expect(ok(npsNoField, " 110012345678 ")).toBe("110012345678");
    expect(ok(lwfNoField, "lwf 123")).toBe("LWF123");
    expect(ok(lwfNoField, "KL/LWF-7")).toBe("KL/LWF-7");
    expect(ok(npsNoField, "-1")).toBe("-1");
  });

  it("refuses a value with no letter or digit (a ghost value with an empty last four), and any other character such as an emoji", () => {
    for (const schema of [licenceField, pfNoField, esiNoField, npsNoField, lwfNoField]) {
      for (const bad of ["---", "-", "/", "/-/", "- -", "AB\u{1F600}12", "\u{1F600}", "AB#12", "AB.12"]) refused(schema, bad);
    }
    expect(npsNoField.safeParse("---").error.issues[0].message).toBe(NPS_MESSAGE);
    expect(lwfNoField.safeParse("-").error.issues[0].message).toBe(LWF_MESSAGE);
    expect(pfNoField.safeParse("---").error.issues[0].message).toBe(PF_MESSAGE);
  });
  it("refuses more than 30 characters, and characters outside the set for licence / PF / ESI", () => {
    const long = "A".repeat(31);
    for (const schema of [licenceField, pfNoField, esiNoField, npsNoField, lwfNoField]) refused(schema, long);
    for (const schema of [licenceField, pfNoField, esiNoField]) refused(schema, "AB#12");
  });
});

describe("UAN", () => {
  it("accepts 12 digits", () => expect(ok(uanField, "1001 2345 6789")).toBe("100123456789"));
  it("refuses 11 or 13 digits and letters", () => {
    for (const bad of ["10012345678", "1001234567890", "10012345678A"]) refused(uanField, bad, UAN_MESSAGE);
  });
});

describe("bank", () => {
  it("IFSC: accepts SBIN0001234 (upper-cased), refuses a fifth character that is not 0", () => {
    expect(ok(ifscField, "sbin0001234")).toBe("SBIN0001234");
    for (const bad of ["SBIN1001234", "SBI00001234", "SBIN000123", "SBIN00012345"]) refused(ifscField, bad, IFSC_MESSAGE);
  });
  it("account number: 6 to 20 digits; 5 digits, 21 digits and letters refused", () => {
    expect(ok(accountNoField, "123456")).toBe("123456");
    expect(ok(accountNoField, "1234 5678 9012")).toBe("123456789012");
    expect(ok(accountNoField, "1".repeat(20))).toBe("1".repeat(20));
    for (const bad of ["12345", "1".repeat(21), "12345A78"]) refused(accountNoField, bad, ACCOUNT_MESSAGE);
  });
  it("the whole schema: bank id as text or number, blank clears, text limits", () => {
    expect(saveBankSchema.parse({ bankId: "4", branch: " Kollam ", salaryType: "", expectedUpdatedAt: "" })).toMatchObject({ bankId: 4, branch: "Kollam", salaryType: null, expectedUpdatedAt: null });
    expect(saveBankSchema.parse({ bankId: "", expectedUpdatedAt: null }).bankId).toBeNull();
    expect(saveBankSchema.safeParse({ bankId: "4x", expectedUpdatedAt: null }).success).toBe(false);
    expect(saveBankSchema.safeParse({ branch: "B".repeat(151), expectedUpdatedAt: null }).success).toBe(false);
    expect(saveBankSchema.safeParse({ salaryType: "S".repeat(31), expectedUpdatedAt: null }).success).toBe(false);
  });
});

describe("the statutory schema", () => {
  it("status flags: undefined keeps, true / false / 'on' / '' are read as yes or no", () => {
    expect(saveStatutorySchema.parse({ pfStatus: "on", esiStatus: false, npsStatus: "", expectedUpdatedAt: null })).toMatchObject({ pfStatus: true, esiStatus: false, npsStatus: false });
    expect(saveStatutorySchema.parse({ expectedUpdatedAt: null }).lwfStatus).toBeUndefined();
    expect(saveStatutorySchema.safeParse({ pfStatus: "maybe", expectedUpdatedAt: null }).success).toBe(false);
  });

  it("a bad PAN inside the whole schema: the ZodError carries no value", () => {
    const result = saveStatutorySchema.safeParse({ pan: "ABCDE12345", aadhaar: "0123 4567 8901", expectedUpdatedAt: null });
    expect(result.success).toBe(false);
    const text = JSON.stringify(result.error.issues) + result.error.message;
    expect(text).not.toContain("ABCDE12345");
    expect(text).not.toContain("0123 4567 8901");
    expect(text).not.toContain("012345678901");
    expect(result.error.issues.map((issue) => issue.message)).toEqual(expect.arrayContaining([PAN_MESSAGE, AADHAAR_MESSAGE]));
  });

  it("refuses a lock token that is not an ISO time", () => {
    expect(saveStatutorySchema.safeParse({ expectedUpdatedAt: "yesterday" }).success).toBe(false);
  });
});
