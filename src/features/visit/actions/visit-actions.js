"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";

// One service call each; the service checks the permission, validates, books in one transaction and audits.

// The sessions, free tokens or time slots and the doctor's details for a date (the Consultation card on the forms). Read only.
export async function visitAvailabilityAction(data) {
  return runAction((actor) => visitService.availability(actor, data));
}

// The Appointment screen: every doctor with the free tokens or time slots of a day, by speciality. Read only.
export async function appointmentBoardAction(data) {
  return runAction((actor) => visitService.board(actor, data));
}

// Holds a token or time slot for a person: no patient and no visit is created. For a new person (name + mobile) or a returning patient.
export async function bookAppointmentAction(data) {
  return runAction(async (actor) => {
    const result = await visitService.bookAppointment(actor, data);
    revalidatePath("/clinic/appointments");
    return result;
  });
}

// Cancels a booked appointment; its token or slot is free again.
export async function cancelAppointmentAction(appointmentId, data) {
  return runAction(async (actor) => {
    const result = await visitService.cancelAppointment(actor, appointmentId, data);
    revalidatePath("/clinic/appointments");
    return result;
  });
}

// Bulk: cancels the selected held appointments (real visits are never touched).
export async function cancelAppointmentsAction(data) {
  return runAction(async (actor) => {
    const result = await visitService.cancelAppointments(actor, data);
    revalidatePath("/clinic/appointments");
    return result;
  });
}

// Bulk: moves the selected held appointments to another doctor (same or another department) and session of the same day.
export async function transferAppointmentsAction(data) {
  return runAction(async (actor) => {
    const result = await visitService.transferAppointments(actor, data);
    revalidatePath("/clinic/appointments");
    return result;
  });
}

// Changes the number of one held token inside its doctor and session (for example 1 to 5).
export async function moveAppointmentTokenAction(appointmentId, data) {
  return runAction(async (actor) => {
    const result = await visitService.moveAppointmentToken(actor, appointmentId, data);
    revalidatePath("/clinic/appointments");
    return result;
  });
}

// Changes the token number of a booked visit (registration or revisit) inside its doctor and session; only the queue number changes.
export async function moveVisitTokenAction(visitId, data) {
  return runAction(async (actor) => {
    const result = await visitService.moveVisitToken(actor, visitId, data);
    revalidatePath("/clinic/appointments");
    revalidatePath("/clinic/visits/new");
    return result;
  });
}

// The held appointments of today, for the "Appointment" button on the registration and Visit registration screens. Read only.
export async function checkInAppointmentsAction() {
  return runAction((actor) => visitService.listAppointmentsForCheckIn(actor));
}

// The held appointments of one returning patient from today on (shown as a prompt when a UHID is entered). Read only.
export async function appointmentsForPatientAction(patientId) {
  return runAction((actor) => visitService.appointmentsForPatient(actor, patientId));
}

// The fees the booking will charge (the Consultation card shows them before saving). Read only.
export async function visitQuoteAction(data) {
  return runAction((actor) => visitService.quote(actor, data));
}

// A visit for a patient who is already registered.
export async function bookVisitAction(data) {
  return runAction(async (actor) => {
    const result = await visitService.book(actor, data);
    revalidatePath("/clinic/patients");
    revalidatePath("/clinic/visits/new");
    revalidatePath("/clinic/appointments");
    if (data?.patientId) revalidatePath(`/clinic/patients/${data.patientId}`);
    return result;
  });
}

// More money for a visit that is not fully paid.
export async function addVisitPaymentAction(visitId, data) {
  return runAction(async (actor) => {
    const result = await visitService.addPayment(actor, visitId, data);
    revalidatePath("/clinic/patients");
    return result;
  });
}

// Cancels a booked visit: its token or time slot is free again, and money taken goes back (needs the refund right).
export async function cancelVisitAction(visitId, data) {
  return runAction(async (actor) => {
    const result = await visitService.cancel(actor, visitId, data);
    revalidatePath("/clinic/patients");
    return result;
  });
}

// The desk's patient lookup on the visit registration page: a UHID, mobile number or name. Needs the patient View right (the patient
// service checks it and the campus); only what the desk needs is returned, never the medical history.
export async function findPatientsForVisitAction(q) {
  return runAction(async (actor) => {
    const result = await patientService.search(actor, { q, status: "all", page: 1 });
    return result.items.slice(0, 10).map((p) => ({
      id: p.id,
      uhid: p.uhid,
      fullName: p.fullName,
      gender: p.gender,
      dateOfBirth: p.dateOfBirth,
      dobIsEstimated: p.dobIsEstimated,
      mobileNo: p.mobileNo,
      categoryName: p.categoryName,
      isActive: p.isActive,
    }));
  });
}
