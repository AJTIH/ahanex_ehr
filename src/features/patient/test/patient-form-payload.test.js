import { describe, expect, it } from "vitest";
import { EMPTY_VALUES, patientFormResolver, toDuplicatePayload, toRegisterPayload } from "../components/patient-form-payload";

const filled = (patch = {}) => ({
  ...EMPTY_VALUES,
  fullName: "Ajith Arjun",
  dateOfBirth: "1990-05-05",
  gender: "MALE",
  categoryId: "1",
  mobileNo: "98470 12345",
  address: { ...EMPTY_VALUES.address, line1: "12 Temple Road" },
  consultation: { doctorId: "4", visitDate: "2026-12-01", sessionId: "1", slotStart: "", overLimit: false, payments: [] },
  ...patch,
});

describe("toRegisterPayload", () => {
  it("sends the date of birth, not the age, in date mode", () => {
    const payload = toRegisterPayload(filled({ ageYears: "30" }));
    expect(payload.dateOfBirth).toBe("1990-05-05");
    expect(payload).not.toHaveProperty("ageYears");
  });

  it("sends the age, not the date of birth, in age mode", () => {
    const payload = toRegisterPayload(filled({ dobMode: "age", ageYears: "30", dateOfBirth: "1990-05-05" }));
    expect(payload.ageYears).toBe("30");
    expect(payload).not.toHaveProperty("dateOfBirth");
  });

  it("turns blank optional fields into null and leaves a blank emergency contact out", () => {
    const payload = toRegisterPayload(filled());
    expect(payload).toMatchObject({ altMobileNo: null, email: null, emergencyContact: null, confirmDuplicate: false });
  });

  it("keeps an emergency contact once any of its fields is filled, and carries the confirmation", () => {
    const payload = toRegisterPayload(filled({ emergencyContact: { contactName: "Meera", relationshipId: "", mobileNo: "" } }), { confirmDuplicate: true });
    expect(payload.emergencyContact).toMatchObject({ contactName: "Meera" });
    expect(payload.confirmDuplicate).toBe(true);
  });
});

describe("toDuplicatePayload", () => {
  it("has only what the duplicate check reads", () => {
    expect(Object.keys(toDuplicatePayload(filled())).sort()).toEqual(["ageYears", "dateOfBirth", "fullName", "mobileNo"]);
  });
});

describe("patientFormResolver", () => {
  it("accepts a complete form", async () => {
    expect((await patientFormResolver(filled())).errors).toEqual({});
  });

  it("reports the required fields with the server's messages", async () => {
    const { errors } = await patientFormResolver(EMPTY_VALUES);
    expect(errors.fullName.message).toBeTruthy();
    expect(errors.gender).toBeTruthy();
    expect(errors.categoryId.message).toBe("Choose one.");
    expect(errors.mobileNo.message).toBe("Enter a 10 digit mobile number.");
    expect(errors.address.line1.message).toBe("Enter the address.");
    expect(errors.dateOfBirth.message).toBeTruthy();
  });

  it("shows the missing age on the age field in age mode", async () => {
    const { errors } = await patientFormResolver(filled({ dobMode: "age", ageYears: "" }));
    expect(errors.ageYears).toBeTruthy();
    expect(errors.dateOfBirth).toBeUndefined();
  });

  it("refuses a future date of birth", async () => {
    const { errors } = await patientFormResolver(filled({ dateOfBirth: "2999-01-01" }));
    expect(errors.dateOfBirth.message).toContain("real date of birth");
  });

  it("expects the whole emergency contact once one field is filled", async () => {
    const { errors } = await patientFormResolver(filled({ emergencyContact: { contactName: "Meera Arjun", relationshipId: "", mobileNo: "" } }));
    expect(errors.emergencyContact.relationshipId.message).toBe("Choose one.");
    expect(errors.emergencyContact.mobileNo.message).toBe("Enter a 10 digit mobile number.");
    expect(errors.emergencyContact.contactName).toBeUndefined();
  });

  it("validates a bad pincode and email", async () => {
    const { errors } = await patientFormResolver(filled({ email: "nope", address: { ...EMPTY_VALUES.address, line1: "x", pincode: "12" } }));
    expect(errors.email.message).toBe("Enter a valid email address.");
    expect(errors.address.pincode.message).toBe("Enter a 6 digit pincode.");
  });
});
