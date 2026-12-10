"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { patientService } from "@/features/patient/services/patientService";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { paths } from "@/features/ip-admission/constants/ip-admission-constants";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

export async function admitAction(data) {
  return runAction(async (actor) => {
    const result = await ipAdmissionService.admit(actor, data);
    revalidatePath(paths.admissions);
    revalidatePath(paths.requests);
    revalidatePath(paths.home);
    return result;
  });
}

export async function updateAdmissionAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipAdmissionService.update(actor, id, data);
    revalidatePath(paths.admissions);
    revalidatePath(paths.admission(id));
    return result;
  });
}

export async function setAdmissionDocumentAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipAdmissionService.setDocument(actor, id, data);
    revalidatePath(paths.admission(id));
    return result;
  });
}

export async function cancelAdmissionAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipAdmissionService.cancel(actor, id, data);
    revalidatePath(paths.admissions);
    revalidatePath(paths.admission(id));
    revalidatePath(paths.home);
    return result;
  });
}

export async function declineAdmissionRequestAction(requestId, data) {
  return runAction(async (actor) => {
    const result = await ipAdmissionService.declineRequest(actor, requestId, data);
    revalidatePath(paths.requests);
    revalidatePath(paths.home);
    return result;
  });
}

// The desk's patient lookup on the admission form: a UHID, mobile number or name. The patient service checks the View right and the campus;
// only what the desk needs is returned, never the medical history.
export async function findPatientsForAdmissionAction(q) {
  return runAction(async (actor) => {
    const result = await patientService.search(actor, { q, status: "active", page: 1 });
    return result.items.slice(0, 10).map((p) => ({ id: p.id, uhid: p.uhid, fullName: p.fullName, mobileNo: p.mobileNo, gender: p.gender, categoryName: p.categoryName, dateOfBirth: p.dateOfBirth }));
  });
}

// The chosen patient's details for the admission form (mobile, gender, birth date and the present address). The patient service checks the
// View right and the campus and audits the opening; the medical history, allergies and ID numbers are not passed on.
export async function patientDetailsForAdmissionAction(patientId) {
  return runAction(async (actor) => {
    const { patient, address } = await patientService.get(actor, Number(patientId));
    const parts = address ? [address.line1, address.line2, address.city, address.district, address.state, address.pincode].filter(Boolean) : [];
    return { mobileNo: patient.mobileNo, altMobileNo: patient.altMobileNo ?? null, gender: patient.gender, dateOfBirth: patient.dateOfBirth, categoryName: patient.categoryName, address: parts.join(", ") };
  });
}

// The patient's admission requests that still wait for the desk, so a manually found patient can load one into the form. Needs the request-view right.
export async function patientRequestsForAdmissionAction(patientId) {
  return runAction(async (actor) => ipAdmissionService.requestsForPatient(actor, Number(patientId)));
}
