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
