import { describe, expect, it } from "vitest";
import { ageSexText } from "../rules/patient-normalize";
import { quickRegisterSchema } from "../validations/patient-validation";

const consultation = { doctorId: 1, visitDate: "2026-12-01", sessionId: 2, tokenNo: 5 };

describe("quickRegisterSchema", () => {
  it("needs only a name and a mobile number", () => {
    const parsed = quickRegisterSchema.parse({ fullName: "  Asha   Nair ", mobileNo: "98765 43210", consultation });
    expect(parsed).toMatchObject({ fullName: "Asha Nair", mobileNo: "9876543210", ageYears: null, gender: null, categoryId: null });
    expect(parsed.consultation.tokenNo).toBe(5);
  });

  it("refuses a missing name or a bad mobile number", () => {
    expect(quickRegisterSchema.safeParse({ fullName: "", mobileNo: "9876543210", consultation }).success).toBe(false);
    expect(quickRegisterSchema.safeParse({ fullName: "Asha", mobileNo: "123", consultation }).success).toBe(false);
  });

  it("treats blank optional fields as not told", () => {
    const parsed = quickRegisterSchema.parse({ fullName: "Asha", mobileNo: "9876543210", ageYears: "", gender: "", categoryId: "", consultation });
    expect(parsed).toMatchObject({ ageYears: null, gender: null, categoryId: null });
  });
});

describe("ageSexText", () => {
  const today = new Date("2026-11-30");
  it("shows what is known", () => {
    expect(ageSexText({ dateOfBirth: "1990-01-01", dobIsEstimated: false, gender: "FEMALE" }, today)).toBe("36 y · Female");
    expect(ageSexText({ dateOfBirth: "1990-01-01", dobIsEstimated: true, gender: null }, today)).toBe("~36 y");
  });
  it("says so when nothing is recorded", () => {
    expect(ageSexText({ dateOfBirth: null, gender: null }, today)).toBe("Not recorded");
  });
});
