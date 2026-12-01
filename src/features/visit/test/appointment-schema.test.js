import { describe, expect, it } from "vitest";
import { appointmentSchema, cancelAppointmentSchema } from "../validations/visit-validation";

const slot = { doctorId: 1, visitDate: "2026-12-01", sessionId: 2, tokenNo: 5 };

describe("appointmentSchema (a token or time held for a person)", () => {
  it("needs a name and a 10 digit mobile number for a person who is not registered", () => {
    const parsed = appointmentSchema.parse({ ...slot, fullName: "  Asha   Nair ", mobileNo: "98765 43210" });
    expect(parsed).toMatchObject({ fullName: "Asha Nair", mobileNo: "9876543210", patientId: null, tokenNo: 5, slotStart: null });
    expect(appointmentSchema.safeParse({ ...slot, mobileNo: "9876543210" }).success).toBe(false);
    expect(appointmentSchema.safeParse({ ...slot, fullName: "Asha" }).success).toBe(false);
    expect(appointmentSchema.safeParse({ ...slot, fullName: "Asha", mobileNo: "123" }).success).toBe(false);
  });

  it("takes a returning patient by id without a name or mobile number", () => {
    const parsed = appointmentSchema.parse({ ...slot, patientId: 9 });
    expect(parsed).toMatchObject({ patientId: 9, fullName: null, mobileNo: null });
  });

  it("holds a time instead of a token", () => {
    const parsed = appointmentSchema.parse({ doctorId: 1, visitDate: "2026-12-01", sessionId: 2, slotStart: "09:20", patientId: 9 });
    expect(parsed).toMatchObject({ slotStart: "09:20", tokenNo: null });
  });
});

describe("cancelAppointmentSchema", () => {
  it("needs a reason", () => {
    expect(cancelAppointmentSchema.safeParse({ reason: "ab" }).success).toBe(false);
    expect(cancelAppointmentSchema.parse({ reason: " Patient called " }).reason).toBe("Patient called");
  });
});
