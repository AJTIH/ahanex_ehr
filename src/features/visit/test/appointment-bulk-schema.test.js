import { describe, expect, it } from "vitest";
import { appointmentListSchema, bulkCancelAppointmentsSchema, moveAppointmentTokenSchema, transferAppointmentsSchema } from "../validations/visit-validation";

describe("bulk appointment schemas", () => {
  it("needs at least one appointment, each once, and a reason to cancel", () => {
    expect(bulkCancelAppointmentsSchema.parse({ ids: [3, 3, 4], reason: " Doctor on leave " })).toEqual({ ids: [3, 4], reason: "Doctor on leave" });
    expect(bulkCancelAppointmentsSchema.safeParse({ ids: [], reason: "Doctor on leave" }).success).toBe(false);
    expect(bulkCancelAppointmentsSchema.safeParse({ ids: [3], reason: "ab" }).success).toBe(false);
    expect(bulkCancelAppointmentsSchema.safeParse({ ids: Array.from({ length: 201 }, (_, i) => i + 1), reason: "Doctor on leave" }).success).toBe(false);
  });

  it("transfers to a doctor and a session", () => {
    expect(transferAppointmentsSchema.parse({ ids: ["5", 6], doctorId: "2", sessionId: 1 })).toEqual({ ids: [5, 6], doctorId: 2, sessionId: 1 });
    expect(transferAppointmentsSchema.safeParse({ ids: [5], doctorId: "", sessionId: 1 }).success).toBe(false);
  });

  it("changes a token number to a positive number", () => {
    expect(moveAppointmentTokenSchema.parse({ tokenNo: "5" })).toEqual({ tokenNo: 5 });
    expect(moveAppointmentTokenSchema.safeParse({ tokenNo: 0 }).success).toBe(false);
  });
});

describe("appointmentListSchema (the token list file)", () => {
  it("takes a day and a format, and the screen's filters", () => {
    expect(appointmentListSchema.parse({ visitDate: "2026-12-01", format: "pdf" })).toMatchObject({ status: "all", speciality: null, doctorId: null, sessionId: null });
    expect(appointmentListSchema.parse({ visitDate: "2026-12-01", format: "xlsx", doctorId: "4", status: "booked" })).toMatchObject({ doctorId: 4, status: "booked" });
    expect(appointmentListSchema.safeParse({ visitDate: "2026-12-01", format: "csv" }).success).toBe(false);
  });
});

describe("moveBookingSchema (drag and drop onto a free token or time)", () => {
  it("takes exactly one of a token or a time", async () => {
    const { moveBookingSchema } = await import("../validations/visit-validation");
    expect(moveBookingSchema.parse({ tokenNo: "5" })).toEqual({ tokenNo: 5, slotStart: null });
    expect(moveBookingSchema.parse({ slotStart: "09:20" })).toEqual({ tokenNo: null, slotStart: "09:20" });
    expect(moveBookingSchema.safeParse({}).success).toBe(false);
    expect(moveBookingSchema.safeParse({ tokenNo: 5, slotStart: "09:20" }).success).toBe(false);
  });
});
