import "server-only";
import { randomBytes } from "node:crypto";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { readDoctorPhoto, removeDoctorPhoto, saveDoctorPhoto } from "@/lib/storage/doctor-photos";
import { MAX_PHOTO_BYTES, PHOTO_MIME_BY_EXT, detectPhotoExtension } from "@/lib/storage/photo-type";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import { createDoctorSchema, updateDoctorSchema } from "@/features/doctor/validations/doctor-validation";

// The one owner of the doctors table. Order inside every write: permission -> validate -> business rules -> one transaction
// (write + audit). Audit rows name the doctor by id and list changed FIELD NAMES, never the values.

const notFound = () => new AppError("Doctor not found.", { code: "DOCTOR_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "doctors", ...entry }, conn);
}

// A doctor of another campus does not exist as far as this user is concerned.
async function load(actor, id, conn) {
  const doctor = await doctorRepository.getDoctor(id, conn);
  if (!doctor || doctor.campusId !== Number(actor.activeCampusId)) throw notFound();
  return doctor;
}

// The registration number and the linked login must each belong to one doctor only.
async function assertFree(actor, data, exceptId = null) {
  if (data.registrationNo) {
    const other = await doctorRepository.findByRegistrationNo(actor.activeCampusId, data.registrationNo);
    if (other && other !== Number(exceptId)) throw errors.conflict("A doctor with this registration number already exists.");
  }
  if (data.userId) {
    const other = await doctorRepository.findByUserId(data.userId);
    if (other && other !== Number(exceptId)) throw errors.conflict("This login is already linked to another doctor.");
  }
}

// The speciality and specialization must exist on this campus; a new choice must be active (an old, since-deactivated one is kept).
// Returns the speciality's name, which is also kept in the doctors.speciality text column.
async function resolveMasters(actor, data, before = null) {
  let specialityName = null;
  if (data.specialityId) {
    const row = await clinicMasterRepository.getRow(CLINIC_MASTERS.specialities, data.specialityId);
    if (!row || Number(row.campus_id) !== Number(actor.activeCampusId)) throw errors.validation("Choose a valid speciality.");
    if (!Number(row.is_active) && data.specialityId !== before?.specialityId) throw errors.validation("This speciality is no longer in use. Choose another.");
    specialityName = row.name;
  }
  if (data.specializationId) {
    const row = await clinicMasterRepository.getRow(CLINIC_MASTERS.specializations, data.specializationId);
    if (!row || Number(row.campus_id) !== Number(actor.activeCampusId)) throw errors.validation("Choose a valid specialization.");
    if (!Number(row.is_active) && data.specializationId !== before?.specializationId) throw errors.validation("This specialization is no longer in use. Choose another.");
  }
  return specialityName;
}

export const doctorService = {
  // The active specialities and specializations for the doctor form (plain id + name). A doctor's current, since-deactivated choice is
  // added by the form's page so it stays selectable.
  async formOptions(actor) {
    if (!hasPermission(actor, "CLINIC.DOCTOR.EDIT")) await requirePermission(actor, "CLINIC.DOCTOR.ADD");
    const [specialities, specializations] = await Promise.all([
      clinicMasterRepository.listRows(CLINIC_MASTERS.specialities, actor.activeCampusId),
      clinicMasterRepository.listRows(CLINIC_MASTERS.specializations, actor.activeCampusId),
    ]);
    const pick = (rows) => rows.map((r) => ({ id: Number(r.id), name: r.name, isActive: Boolean(Number(r.is_active)) }));
    // A specialization carries the speciality it belongs to, so the form can offer the ones of the speciality picked.
    return { specialities: pick(specialities), specializations: specializations.map((r) => ({ id: Number(r.id), name: r.name, isActive: Boolean(Number(r.is_active)), specialityId: r.speciality_id == null ? null : Number(r.speciality_id) })) };
  },

  async list(actor, { activeOnly = false } = {}) {
    await requirePermission(actor, "CLINIC.DOCTOR.VIEW");
    return doctorRepository.listDoctors(actor.activeCampusId, { activeOnly });
  },

  async get(actor, id) {
    await requirePermission(actor, "CLINIC.DOCTOR.VIEW");
    return load(actor, id);
  },

  // The logins a doctor can be linked to (for the form).
  async linkableUsers(actor, keepDoctorId = 0) {
    if (!hasPermission(actor, "CLINIC.DOCTOR.EDIT")) await requirePermission(actor, "CLINIC.DOCTOR.ADD");
    return doctorRepository.listLinkableUsers(Number(keepDoctorId) || 0);
  },

  async create(actor, input) {
    await requirePermission(actor, "CLINIC.DOCTOR.ADD");
    const data = createDoctorSchema.parse(input);
    await assertFree(actor, data);
    const speciality = await resolveMasters(actor, data);
    try {
      return await withTransaction(async (conn) => {
        const id = await doctorRepository.insertDoctor({ ...data, speciality, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "DOCTOR_CREATED", entityId: id, summary: `Doctor ${id} created`, newValues: { hasLogin: Boolean(data.userId) } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A doctor with this registration number or login already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "CLINIC.DOCTOR.EDIT");
    const data = updateDoctorSchema.parse(input);
    const before = await load(actor, id);
    await assertFree(actor, data, id);
    const speciality = await resolveMasters(actor, data, before);

    const next = { fullName: data.fullName, qualification: data.qualification, speciality, specialityId: data.specialityId, specializationId: data.specializationId, registrationNo: data.registrationNo, mobileNo: data.mobileNo, userId: data.userId, isActive: data.isActive };
    const changed = Object.keys(next).filter((key) => (before[key] ?? null) !== (next[key] ?? null));
    if (changed.length === 0) return { id: before.id };
    try {
      await withTransaction(async (conn) => {
        await doctorRepository.updateDoctor(id, { ...next, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: before.isActive && !data.isActive ? "DOCTOR_DEACTIVATED" : "DOCTOR_UPDATED",
          entityId: before.id,
          summary: `Doctor ${before.id} ${before.isActive && !data.isActive ? "deactivated" : "updated"}`,
          newValues: { changedFields: changed.join(",") },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A doctor with this registration number or login already exists.");
      throw error;
    }
    return { id: before.id };
  },

  // The photograph: a plain upload in protected storage (like profile pictures and patient photos).
  async setPhoto(actor, id, file) {
    await requirePermission(actor, "CLINIC.DOCTOR.EDIT");
    const doctor = await load(actor, id);
    if (!file || typeof file.arrayBuffer !== "function") throw errors.validation("Choose a photo to upload.");
    if (file.size > MAX_PHOTO_BYTES) throw errors.validation("The photo is too large. Choose one under 1 MB.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = detectPhotoExtension(bytes);
    if (!ext) throw errors.validation("Use a JPG, PNG or WebP photo.");

    const fileName = `${doctor.id}-${randomBytes(8).toString("hex")}.${ext}`;
    await saveDoctorPhoto(fileName, bytes);
    try {
      await withTransaction(async (conn) => {
        await doctorRepository.setPhotoFileName(doctor.id, fileName, actor.id, conn);
        await audit(actor, conn, { eventType: "DOCTOR_PHOTO_CHANGED", entityId: doctor.id, summary: `Photo of doctor ${doctor.id} changed` });
      });
    } catch (error) {
      await removeDoctorPhoto(fileName);
      throw error;
    }
    if (doctor.photoFileName) await removeDoctorPhoto(doctor.photoFileName);
    return { fileName };
  },

  async removePhoto(actor, id) {
    await requirePermission(actor, "CLINIC.DOCTOR.EDIT");
    const doctor = await load(actor, id);
    if (!doctor.photoFileName) return;
    await withTransaction(async (conn) => {
      await doctorRepository.setPhotoFileName(doctor.id, null, actor.id, conn);
      await audit(actor, conn, { eventType: "DOCTOR_PHOTO_REMOVED", entityId: doctor.id, summary: `Photo of doctor ${doctor.id} removed` });
    });
    await removeDoctorPhoto(doctor.photoFileName);
  },

  // { bytes, mime } or null. Whoever may see the doctors, or book a visit (the doctor card on the register form), may see the photo.
  async readPhoto(actor, id) {
    if (!hasPermission(actor, "VISIT.ADD")) await requirePermission(actor, "CLINIC.DOCTOR.VIEW");
    const doctor = await load(actor, id);
    if (!doctor.photoFileName) return null;
    const bytes = await readDoctorPhoto(doctor.photoFileName);
    if (!bytes) return null;
    return { bytes, mime: PHOTO_MIME_BY_EXT[doctor.photoFileName.split(".").pop()] };
  },
};
