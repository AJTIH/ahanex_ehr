"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { patientService } from "@/features/patient/services/patientService";
import { patientDocumentService } from "@/features/patient/services/patientDocumentService";

// One service call each; the service checks the permission, validates and audits.
export async function registerPatientAction(data) {
  return runAction(async (actor) => {
    const result = await patientService.register(actor, data);
    revalidatePath("/clinic/patients");
    revalidatePath("/clinic/registration");
    revalidatePath("/clinic/visits/new");
    return result;
  });
}

// Name + mobile number with the first consultation, from the Appointment screen.
export async function quickRegisterPatientAction(data) {
  return runAction(async (actor) => {
    const result = await patientService.quickRegister(actor, data);
    revalidatePath("/clinic/patients");
    revalidatePath("/clinic/appointments");
    revalidatePath("/clinic/visits/new");
    return result;
  });
}

export async function updatePatientAction(id, data) {
  return runAction(async (actor) => {
    const result = await patientService.update(actor, id, data);
    revalidatePath(`/clinic/patients/${id}`);
    revalidatePath("/clinic/patients");
    return result;
  });
}

// The live duplicate panel on the register form (read-only).
export async function checkPatientDuplicatesAction(data) {
  return runAction((actor) => patientService.checkDuplicates(actor, data));
}

// The cities / towns of one district for the address boxes (read-only).
export async function addressLocalitiesAction(data) {
  return runAction((actor) => patientService.localities(actor, data));
}

// What a pincode stands for (district, state, the places that share it), for the address boxes (read-only).
export async function addressPincodeAction(data) {
  return runAction((actor) => patientService.localitiesByPincode(actor, data));
}

// Cities / towns matching typed text, with pincode, district and state (read-only).
export async function addressCitySearchAction(data) {
  return runAction((actor) => patientService.searchLocalities(actor, data));
}

// The record page. Each revalidates the patient's own page and the list.
function revalidateRecord(id) {
  revalidatePath(`/clinic/patients/${id}`);
  revalidatePath("/clinic/patients");
}

export async function setPatientActiveAction(id, data) {
  return runAction(async (actor) => {
    await patientService.setActive(actor, id, data);
    revalidateRecord(id);
    return { ok: true };
  });
}

export async function updateMedicalHistoryAction(id, data) {
  return runAction(async (actor) => {
    await patientService.updateMedicalHistory(actor, id, data);
    revalidateRecord(id);
    return { ok: true };
  });
}

export async function addAllergyAction(patientId, data) {
  return runAction(async (actor) => {
    const result = await patientService.addAllergy(actor, patientId, data);
    revalidateRecord(patientId);
    return result;
  });
}

export async function updateAllergyAction(patientId, allergyId, data) {
  return runAction(async (actor) => {
    await patientService.updateAllergy(actor, patientId, allergyId, data);
    revalidateRecord(patientId);
    return { ok: true };
  });
}

// The photograph: a plain upload (the browser crops and downsizes it; the service checks the real file type and size).
export async function uploadPatientPhotoAction(patientId, formData) {
  return runAction(async (actor) => {
    await patientService.setPhoto(actor, patientId, formData.get("photo"));
    revalidateRecord(patientId);
    return { ok: true };
  });
}

export async function removePatientPhotoAction(patientId) {
  return runAction(async (actor) => {
    await patientService.removePhoto(actor, patientId);
    revalidateRecord(patientId);
    return { ok: true };
  });
}

// Statutory identifiers: one number in clear for this response only (audited; needs PATIENT.ID.VIEW).
export async function revealPatientIdAction(patientId, field) {
  return runAction((actor) => patientService.revealId(actor, patientId, field));
}

// Documents. Uploading is the file engine's route (/api/files/upload?purpose=PATIENT_DOCUMENT); a save attaches the uploaded files.
export async function removePatientDocumentAction(patientId, documentId) {
  return runAction(async (actor) => {
    const result = await patientDocumentService.remove(actor, patientId, documentId);
    revalidateRecord(patientId);
    return result;
  });
}

// A one-time link to open a document (view in the browser, or download where the file allows it).
export async function openPatientDocumentAction(patientId, documentId, mode) {
  return runAction((actor) => patientDocumentService.requestAccess(actor, patientId, documentId, { mode }));
}

export async function listPatientDocumentsAction(patientId) {
  return runAction((actor) => patientDocumentService.list(actor, patientId));
}
