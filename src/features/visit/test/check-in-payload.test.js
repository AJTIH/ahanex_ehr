import { describe, expect, it } from "vitest";
import { consultationFromAppointment, toConsultationPayload } from "../components/consultation-payload";
import { consultationSchema } from "../validations/visit-validation";
import { checkInPath } from "../components/check-in-dialog";

const token = { id: 12, doctorId: 4, visitDate: "2026-12-01", sessionId: 2, bookingMode: "TOKEN", tokenNo: 5, slotStart: null, patientId: null };
const slot = { ...token, id: 13, bookingMode: "SLOT", tokenNo: null, slotStart: "09:20", patientId: 9 };

describe("checking in a held appointment", () => {
  it("starts the consultation from the appointment's doctor, day, session and token", () => {
    expect(consultationFromAppointment(token, "2026-12-01")).toMatchObject({ doctorId: "4", visitDate: "2026-12-01", sessionId: "2", tokenNo: "5", slotStart: "", appointmentId: "12" });
    expect(consultationFromAppointment(slot)).toMatchObject({ tokenNo: "", slotStart: "09:20", appointmentId: "13" });
  });

  it("sends the token and the appointment id with the booking, and the server schema accepts them", () => {
    const payload = toConsultationPayload(consultationFromAppointment(token));
    expect(payload).toMatchObject({ tokenNo: "5", appointmentId: "12" });
    expect(consultationSchema.parse(payload)).toMatchObject({ tokenNo: 5, appointmentId: 12 });
  });

  it("sends neither for a normal booking", () => {
    const payload = toConsultationPayload({ doctorId: "4", visitDate: "2026-12-01", sessionId: "2", tokenNo: "", appointmentId: "" });
    expect(consultationSchema.parse(payload)).toMatchObject({ tokenNo: null, appointmentId: null });
  });

  it("opens New registration for a person who is not registered and Revisit for a returning patient", () => {
    expect(checkInPath(token)).toBe("/clinic/registration?appointment=12");
    expect(checkInPath(slot)).toBe("/clinic/visits/new?appointment=13");
  });
});
