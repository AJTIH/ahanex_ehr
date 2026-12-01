import { bookVisitSchema } from "../validations/visit-validation.js";

// The booking forms keep what was typed / chosen as text. This turns the "consultation" part of a form into the payload the service takes,
// and runs the same zod schema the server runs, so the form shows the server's own messages.

// tokenNo and appointmentId stay empty unless the booking checks in a held appointment (then they hold that appointment's token and its id).
export const emptyConsultation = (today = "") => ({ doctorId: "", visitDate: today, sessionId: "", slotStart: "", tokenNo: "", appointmentId: "", overLimit: false, payments: [] });

// The starting consultation of a form that checks in the held appointment `a`.
export const consultationFromAppointment = (a, today = "") => ({
  ...emptyConsultation(today),
  doctorId: String(a.doctorId),
  visitDate: a.visitDate,
  sessionId: String(a.sessionId),
  slotStart: a.slotStart ?? "",
  tokenNo: a.tokenNo == null ? "" : String(a.tokenNo),
  appointmentId: String(a.id),
});

export const emptyPayment = (amount = "") => ({ mode: "CASH", amount, reference: "" });

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

// A payment row with nothing in it (no amount and no reference) is ignored rather than refused.
const usedPayment = (p) => !blank(p.amount) || !blank(p.reference);

export function toConsultationPayload(c) {
  const consultation = c ?? emptyConsultation();
  return {
    doctorId: consultation.doctorId,
    visitDate: consultation.visitDate,
    sessionId: consultation.sessionId,
    slotStart: blank(consultation.slotStart) ? null : consultation.slotStart,
    tokenNo: blank(consultation.tokenNo) ? null : consultation.tokenNo,
    appointmentId: blank(consultation.appointmentId) ? null : consultation.appointmentId,
    overLimit: Boolean(consultation.overLimit),
    payments: (consultation.payments ?? []).filter(usedPayment).map((p) => ({ mode: p.mode, amount: p.amount, reference: blank(p.reference) ? null : p.reference })),
  };
}

// Puts a zod issue list into React Hook Form's error shape ("a.b.0.c" becomes nested objects; the first message per field wins).
export function issuesToErrors(issues, prefix = []) {
  const errors = {};
  for (const issue of issues) {
    const keys = [...prefix, ...issue.path.map(String)];
    if (keys.length === 0) continue;
    let node = errors;
    keys.forEach((key, index) => {
      if (index === keys.length - 1) node[key] ??= { type: "validation", message: issue.message };
      else node = node[key] ??= {};
    });
  }
  return errors;
}

// React Hook Form resolver of the "New visit" form: { consultation } plus the patient it is for.
export function newVisitResolver(patientId) {
  return async (values) => {
    const result = bookVisitSchema.safeParse({ ...toConsultationPayload(values.consultation), patientId });
    if (result.success) return { values, errors: {} };
    return { values: {}, errors: issuesToErrors(result.error.issues, ["consultation"]) };
  };
}
