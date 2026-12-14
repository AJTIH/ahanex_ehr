"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { doctorService } from "@/features/doctor/services/doctorService";

export async function createDoctorAction(data) {
  return runAction(async (actor) => {
    const result = await doctorService.create(actor, data);
    revalidatePath("/settings/clinic/doctors");
    return result;
  });
}

export async function updateDoctorAction(id, data) {
  return runAction(async (actor) => {
    await doctorService.update(actor, id, data);
    revalidatePath("/settings/clinic/doctors");
    return { ok: true };
  });
}

// The photograph: a plain upload (the browser crops and downsizes it; the service checks the real file type and size).
export async function uploadDoctorPhotoAction(id, formData) {
  return runAction(async (actor) => {
    await doctorService.setPhoto(actor, id, formData.get("photo"));
    revalidatePath("/settings/clinic/doctors");
    return { ok: true };
  });
}

export async function removeDoctorPhotoAction(id) {
  return runAction(async (actor) => {
    await doctorService.removePhoto(actor, id);
    revalidatePath("/settings/clinic/doctors");
    return { ok: true };
  });
}
