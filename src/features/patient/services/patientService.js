import "server-only";
import { randomBytes } from "node:crypto";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { visitService } from "@/features/visit/services/visitService";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import * as hrMasterRepository from "@/features/hr-master/repositories/hrMasterRepository";
import { HR_MASTERS } from "@/features/hr-master/constants/hr-masters";
import { CLINIC_DOCUMENT_TYPES } from "@/features/patient/constants/patient-constants";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as detailRepository from "@/features/patient/repositories/patientDetailRepository";
import { decryptValue, encryptValue, last4 } from "@/lib/profile/profile-crypto";
import { auditSensitiveRead } from "@/lib/auth/sensitive";
import { patientDocumentService } from "@/features/patient/services/patientDocumentService";
import { readPatientPhoto, removePatientPhoto, savePatientPhoto } from "@/lib/storage/patient-photos";
import { MATCH, findDuplicates } from "@/features/patient/rules/duplicate-rules";
import { estimatedDobFromAge, normalizeName } from "@/features/patient/rules/patient-normalize";
import { parseSearchText } from "@/features/patient/rules/search-query";
import {
  addressDistrictSchema,
  addressPincodeSchema,
  addressCitySearchSchema,
  duplicateCheckSchema,
  medicalHistorySchema,
  quickRegisterSchema,
  registerPatientSchema,
  searchSchema,
  setActiveSchema,
  allergySchema,
  updateAllergySchema,
  updatePatientSchema,
} from "@/features/patient/validations/patient-validation";

// The one owner of the patient tables. Order inside every write: permission -> validate -> business rules -> one transaction
// (write + audit). Audit rows name the patient by UHID and list changed FIELD NAMES, never names, numbers or clinical text
// (CLAUDE.md rule 6).

const PAGE_SIZE = 25;

// Kept under Next's default 1 MB Server Action body limit; the browser downsizes before uploading. The type is decided from the
// file's own bytes, never from the client-supplied name or MIME type.
const MAX_PHOTO_BYTES = 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIME_BY_EXT = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

function detectPhotoExtension(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}
const notFound = () => new AppError("Patient not found.", { code: "PATIENT_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "patients", ...entry }, conn);
}

// A patient of another campus does not exist as far as this user is concerned.
async function loadPatient(actor, id, conn) {
  const patient = await patientRepository.getPatientById(id, conn);
  if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw notFound();
  return patient;
}

// The category / relationship must exist on this campus; a new choice must be active (an old, since-deactivated one is kept).
async function assertMaster(actor, key, id, label, { allowInactive = false } = {}) {
  const row = await clinicMasterRepository.getRow(CLINIC_MASTERS[key], id);
  if (!row || Number(row.campus_id) !== Number(actor.activeCampusId)) throw errors.validation(`Choose a valid ${label}.`);
  if (!allowInactive && !Number(row.is_active)) throw errors.validation(`This ${label} is no longer in use. Choose another.`);
}

function resolveBirth(data) {
  if (data.dateOfBirth) return { dateOfBirth: data.dateOfBirth, dobIsEstimated: false };
  return { dateOfBirth: estimatedDobFromAge(data.ageYears), dobIsEstimated: true };
}

const rowFor = (actor, data, extra = {}) => ({
  campusId: actor.activeCampusId,
  fullName: data.fullName,
  fullNameSearch: normalizeName(data.fullName),
  ...resolveBirth(data),
  gender: data.gender,
  mobileNo: data.mobileNo,
  altMobileNo: data.altMobileNo,
  email: data.email,
  categoryId: data.categoryId,
  ...extra,
});

async function duplicatesOf(actor, data, excludeId = null) {
  const birth = resolveBirth(data);
  const found = await patientRepository.findDuplicateCandidates({ campusId: actor.activeCampusId, mobileNo: data.mobileNo, dateOfBirth: birth.dateOfBirth });
  const candidates = excludeId == null ? found : found.filter((p) => p.id !== Number(excludeId));
  return findDuplicates({ fullName: data.fullName, mobileNo: data.mobileNo, ...birth }, candidates);
}

// What the duplicate panel shows: enough to recognise the person, no clinical data.
const duplicateView = (d) => ({
  id: d.patient.id,
  uhid: d.patient.uhid,
  fullName: d.patient.fullName,
  dateOfBirth: d.patient.dateOfBirth,
  dobIsEstimated: d.patient.dobIsEstimated,
  mobileNo: d.patient.mobileNo,
  isActive: d.patient.isActive,
  level: d.level,
  reasons: d.reasons,
});

// The address lists the form picks from, as plain names (the patient keeps its address as text). They are the HR masters (Settings > HRM >
// States, Districts, Localities), the one address list of the app. States and districts are small and go with the form; the localities
// (thousands in all) are fetched for one district at a time (`localities` below).
async function addressPlaces(campusId) {
  const [states, districts] = await Promise.all([
    hrMasterRepository.listActiveRows(HR_MASTERS.states, campusId),
    hrMasterRepository.listActiveRows(HR_MASTERS.districts, campusId),
  ]);
  return { states: states.map((r) => r.name), districts: districts.map((r) => ({ name: r.name, state: r.parent_name })) };
}

// ---- statutory identifiers (Aadhaar, ABHA, other ID): stored encrypted with only the last four characters in clear ----
const ID_COLUMNS = {
  aadhaar: { enc: "aadhaar_enc", last4: "aadhaar_last4", reveal: "Aadhaar" },
  abha: { enc: "abha_enc", last4: "abha_last4", reveal: "ABHA" },
  otherId: { enc: "other_id_enc", last4: "other_id_last4", reveal: "other ID" },
};

// The columns to write for a save: a given number replaces the stored one, a field listed in `clear` is taken off, anything else stays.
// Returns { columns, changed } (changed = identifier NAMES only, for the audit row).
function idColumns(ids, clear = []) {
  const columns = {};
  const changed = [];
  const given = { aadhaar: ids?.aadhaar ?? null, abha: ids?.abha ?? null, otherId: ids?.otherIdNo ?? null };
  for (const key of Object.keys(ID_COLUMNS)) {
    const { enc, last4: tail } = ID_COLUMNS[key];
    if (given[key]) {
      columns[enc] = encryptValue(given[key]);
      columns[tail] = last4(given[key]) || null;
      if (key === "otherId") columns.other_id_type = ids.otherIdType;
      changed.push(key);
    } else if (clear.includes(key)) {
      columns[enc] = null;
      columns[tail] = null;
      if (key === "otherId") columns.other_id_type = null;
      changed.push(key);
    }
  }
  // Only the type of the other ID changed (the number stays): allowed, the stored number then belongs to the new type.
  if (!("other_id_type" in columns) && ids?.otherIdType && !given.otherId) {
    columns.other_id_type = ids.otherIdType;
    changed.push("otherIdType");
  }
  return { columns, changed };
}

export const patientService = {
  // The choices on the register / edit form: active categories and relationships of this campus (plain id + name).
  async formOptions(actor) {
    if (!hasPermission(actor, "PATIENT.EDIT")) await requirePermission(actor, "PATIENT.ADD");
    const [categories, relationships] = await Promise.all([
      clinicMasterRepository.listRows(CLINIC_MASTERS["patient-categories"], actor.activeCampusId),
      clinicMasterRepository.listRows(CLINIC_MASTERS.relationships, actor.activeCampusId),
    ]);
    const pick = (rows) => rows.filter((r) => Number(r.is_active)).map((r) => ({ id: Number(r.id), name: r.name }));
    return { categories: pick(categories), relationships: pick(relationships), places: await addressPlaces(actor.activeCampusId) };
  },

  // The cities / towns of one district for the address boxes: [{ name, pincode }] (pincode "" when the locality has none). Same rights as the form.
  async localities(actor, input) {
    if (!hasPermission(actor, "PATIENT.EDIT")) await requirePermission(actor, "PATIENT.ADD");
    const { state, district } = addressDistrictSchema.parse(input);
    const rows = await hrMasterRepository.listActiveLocalitiesOf(actor.activeCampusId, state, district);
    return rows.map((r) => ({ name: r.name, pincode: r.pincode ?? "" }));
  },

  // What a pincode stands for, for the address boxes: [{ name, pincode, district, state }] (empty when the pincode is not in the lists). Same rights as the form.
  async localitiesByPincode(actor, input) {
    if (!hasPermission(actor, "PATIENT.EDIT")) await requirePermission(actor, "PATIENT.ADD");
    const { pincode } = addressPincodeSchema.parse(input);
    const rows = await hrMasterRepository.listActiveLocalitiesByPincode(actor.activeCampusId, pincode);
    return rows.map((r) => ({ name: r.name, pincode: r.pincode, district: r.district, state: r.state }));
  },

  // Cities / towns matching typed text, each with its pincode, district and state, so a pick fills the whole address. Same rights as the form.
  async searchLocalities(actor, input) {
    if (!hasPermission(actor, "PATIENT.EDIT")) await requirePermission(actor, "PATIENT.ADD");
    const { q } = addressCitySearchSchema.parse(input);
    const rows = await hrMasterRepository.searchActiveLocalities(actor.activeCampusId, q);
    return rows.map((r) => ({ name: r.name, pincode: r.pincode ?? "", district: r.district, state: r.state }));
  },

  // The live duplicate panel on the register form (and, as a warning only, on the edit form). Read-only; needs the right to register or edit.
  async checkDuplicates(actor, input) {
    if (!hasPermission(actor, "PATIENT.EDIT")) await requirePermission(actor, "PATIENT.ADD");
    const data = duplicateCheckSchema.parse(input);
    return (await duplicatesOf(actor, data, data.excludePatientId)).map(duplicateView);
  },

  // What the edit form starts from: the patient, the current address and the primary emergency contact. Needs the edit right (the
  // changes themselves are audited when saved, so this read is not).
  async getForEdit(actor, id) {
    await requirePermission(actor, "PATIENT.EDIT");
    const patient = await loadPatient(actor, id);
    const [address, contacts] = await Promise.all([detailRepository.getCurrentAddress(patient.id), detailRepository.listContacts(patient.id)]);
    return { patient, address, contact: contacts[0] ?? null };
  },

  async register(actor, input) {
    await requirePermission(actor, "PATIENT.ADD");
    const data = registerPatientSchema.parse(input);
    const hasClinical = data.allergies.length > 0 || Boolean(data.medicalHistory);
    if (hasClinical) await requirePermission(actor, "PATIENT.CLINICAL.EDIT");

    await assertMaster(actor, "patient-categories", data.categoryId, "patient category");
    if (data.emergencyContact) await assertMaster(actor, "relationships", data.emergencyContact.relationshipId, "relationship");

    const duplicates = await duplicatesOf(actor, data);
    const strong = duplicates.filter((d) => d.level === MATCH.STRONG);
    if (strong.length > 0 && !data.confirmDuplicate) {
      throw errors.conflict(`A patient with this mobile number and name is already registered (${strong.map((d) => d.patient.uhid).join(", ")}). Open that record, or confirm to register anyway.`);
    }

    try {
      return await withTransaction(async (conn) => {
        const { formatted: uhid } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: CLINIC_DOCUMENT_TYPES.PATIENT_UHID });
        const id = await patientRepository.insertPatient(rowFor(actor, data, { uhid, medicalHistory: data.medicalHistory, createdBy: actor.id }), conn);
        await detailRepository.insertAddress({ patientId: id, ...data.address, permanent: data.permanentAddress, createdBy: actor.id }, conn);
        if (data.emergencyContact) {
          await detailRepository.insertContact({ patientId: id, ...data.emergencyContact, isPrimary: true, createdBy: actor.id }, conn);
        }
        for (const allergy of data.allergies) await detailRepository.insertAllergy({ patientId: id, ...allergy, notedBy: actor.id }, conn);
        const savedIds = idColumns(data.ids);
        await patientRepository.setIds(id, savedIds.columns, actor.id, conn);
        await patientDocumentService.attach(actor, conn, { id }, data.documents);

        await audit(actor, conn, {
          eventType: "PATIENT_REGISTERED",
          entityId: id,
          summary: `Patient ${uhid} registered`,
          newValues: { uhid, categoryId: data.categoryId, hasEmergencyContact: Boolean(data.emergencyContact), allergyCount: data.allergies.length, idsGiven: savedIds.changed.join(","), documentCount: data.documents.length, referenceDocumentCount: data.referenceDocuments.length },
        });
        if (strong.length > 0) {
          await audit(actor, conn, {
            eventType: "PATIENT_DUPLICATE_CONFIRMED",
            entityId: id,
            summary: `Patient ${uhid} registered although ${strong.map((d) => d.patient.uhid).join(", ")} matched`,
            newValues: { matchedUhids: strong.map((d) => d.patient.uhid).join(",") },
          });
        }
        // The consultation is booked in this same transaction: a refused token, a missing fee or a bad payment undoes the registration too.
        const visit = await visitService.createVisit(conn, actor, { patient: { id, categoryId: data.categoryId, campusId: actor.activeCampusId }, input: data.consultation, withRegistration: true });
        // Reference documents are saved with the visit just booked (its id is known only now).
        await patientDocumentService.attach(actor, conn, { id }, data.referenceDocuments.map((d) => ({ ...d, docType: "REFERENCE" })), { visitId: visit.visitId });
        return { id, uhid, visit };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This patient number was just issued to someone else. Try again.");
      throw error;
    }
  },

  // Name + mobile number (and, when known, age, gender and category) with the first consultation, from the Appointment screen. No address
  // is stored: the desk completes the record later from the patient file. A patient already registered with this mobile number AND name
  // is refused with their UHID so the desk books a revisit instead of creating a second record.
  async quickRegister(actor, input) {
    await requirePermission(actor, "PATIENT.ADD");
    const data = quickRegisterSchema.parse(input);
    if (data.categoryId) await assertMaster(actor, "patient-categories", data.categoryId, "patient category");

    const birth = data.ageYears === null ? { dateOfBirth: null, dobIsEstimated: false } : { dateOfBirth: estimatedDobFromAge(data.ageYears), dobIsEstimated: true };
    const candidates = await patientRepository.findDuplicateCandidates({ campusId: actor.activeCampusId, mobileNo: data.mobileNo, dateOfBirth: birth.dateOfBirth });
    const strong = findDuplicates({ fullName: data.fullName, mobileNo: data.mobileNo, ...birth }, candidates).filter((d) => d.level === MATCH.STRONG);
    if (strong.length > 0) {
      throw errors.conflict(`A patient with this mobile number and name is already registered (${strong.map((d) => d.patient.uhid).join(", ")}). Use Revisit for this patient.`);
    }

    try {
      return await withTransaction(async (conn) => {
        const { formatted: uhid } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: CLINIC_DOCUMENT_TYPES.PATIENT_UHID });
        const row = {
          campusId: actor.activeCampusId,
          fullName: data.fullName,
          fullNameSearch: normalizeName(data.fullName),
          ...birth,
          gender: data.gender,
          mobileNo: data.mobileNo,
          categoryId: data.categoryId,
          uhid,
          createdBy: actor.id,
        };
        const id = await patientRepository.insertPatient(row, conn);
        await audit(actor, conn, {
          eventType: "PATIENT_REGISTERED",
          entityId: id,
          summary: `Patient ${uhid} registered (quick registration)`,
          newValues: { uhid, categoryId: data.categoryId, quick: true },
        });
        const visit = await visitService.createVisit(conn, actor, { patient: { id, categoryId: data.categoryId, campusId: actor.activeCampusId }, input: data.consultation, withRegistration: true });
        return { id, uhid, visit };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This patient number was just issued to someone else. Try again.");
      throw error;
    }
  },

  // Demographics, the current address and the primary emergency contact. Allergies and history have their own methods.
  async update(actor, id, input) {
    await requirePermission(actor, "PATIENT.EDIT");
    const data = updatePatientSchema.parse(input);
    const before = await loadPatient(actor, id);

    if (data.categoryId !== before.categoryId) await assertMaster(actor, "patient-categories", data.categoryId, "patient category");
    if (data.emergencyContact) await assertMaster(actor, "relationships", data.emergencyContact.relationshipId, "relationship", { allowInactive: true });

    return withTransaction(async (conn) => {
      const next = rowFor(actor, data);
      const changed = [];
      for (const [field, key] of [["fullName", "fullName"], ["dateOfBirth", "dateOfBirth"], ["gender", "gender"], ["mobileNo", "mobileNo"], ["altMobileNo", "altMobileNo"], ["email", "email"], ["categoryId", "categoryId"]]) {
        if ((before[key] ?? null) !== (next[key] ?? null)) changed.push(field);
      }
      if (before.dobIsEstimated !== next.dobIsEstimated && !changed.includes("dateOfBirth")) changed.push("dateOfBirth");
      if (changed.length > 0) await patientRepository.updateDemographics(id, { ...next, updatedBy: actor.id }, conn);

      const address = await detailRepository.getCurrentAddress(id, conn);
      const fields = ["line1", "line2", "city", "district", "state", "pincode"];
      const sameAddress = address && fields.every((f) => (address[f] ?? null) === (data.address[f] ?? null));
      // The permanent address: an old row without one counts as "same as present", so saving a form that kept it the same changes nothing.
      const savedPermanent = address?.permanent ?? address;
      const nextPermanent = data.permanentAddress ?? data.address;
      const samePermanent = savedPermanent && fields.every((f) => (savedPermanent[f] ?? null) === (nextPermanent[f] ?? null));
      if (!sameAddress || !samePermanent) {
        await detailRepository.retireCurrentAddress(id, conn);
        await detailRepository.insertAddress({ patientId: id, ...data.address, permanent: data.permanentAddress, createdBy: actor.id }, conn);
        if (!sameAddress) changed.push("address");
        if (!samePermanent) changed.push("permanentAddress");
      }

      if (data.removeEmergencyContact) {
        // Taken off the record, not deleted: the row is kept as inactive.
        const [primary] = await detailRepository.listContacts(id, {}, conn);
        if (primary) {
          await detailRepository.updateContact(primary.id, { ...primary, isPrimary: true, isActive: false, updatedBy: actor.id }, conn);
          changed.push("emergencyContact");
        }
      } else if (data.emergencyContact) {
        const [primary] = await detailRepository.listContacts(id, {}, conn);
        const c = data.emergencyContact;
        if (primary) {
          const same = primary.contactName === c.contactName && primary.relationshipId === c.relationshipId && primary.mobileNo === c.mobileNo;
          if (!same) {
            await detailRepository.updateContact(primary.id, { ...c, isPrimary: true, isActive: true, updatedBy: actor.id }, conn);
            changed.push("emergencyContact");
          }
        } else {
          await detailRepository.insertContact({ patientId: id, ...c, isPrimary: true, createdBy: actor.id }, conn);
          changed.push("emergencyContact");
        }
      }

      const savedIds = idColumns(data.ids, data.clearIds);
      if (savedIds.changed.length > 0) {
        await patientRepository.setIds(id, savedIds.columns, actor.id, conn);
        changed.push(...savedIds.changed.map((name) => `id:${name}`));
      }
      if (data.documents.length > 0) {
        await patientDocumentService.attach(actor, conn, { id: Number(id) }, data.documents);
        changed.push("documents");
      }

      if (changed.length > 0) {
        await audit(actor, conn, {
          eventType: "PATIENT_UPDATED",
          entityId: Number(id),
          summary: `Patient ${before.uhid} updated`,
          newValues: { changedFields: changed.join(",") },
        });
      }
      return { id: Number(id), uhid: before.uhid };
    });
  },

  // One identifier in clear, for this response only (the edit screen's "Show" button). Needs PATIENT.ID.VIEW; every call writes its own audit row
  // that names the identifier, never its value. A failed decrypt returns the generic crypto error and writes no read row.
  async revealId(actor, id, field) {
    await requirePermission(actor, "PATIENT.ID.VIEW");
    const spec = ID_COLUMNS[field];
    if (!spec) throw errors.validation("Choose an identifier to show.");
    const patient = await loadPatient(actor, id);
    const stored = await patientRepository.getIdCipher(patient.id, spec.enc);
    if (!stored?.cipher) throw errors.notFound("Nothing is recorded for this field.");
    const value = decryptValue(stored.cipher);
    await withTransaction((conn) => auditSensitiveRead(actor, { entityType: "patients", entityId: patient.id, fields: [`patient_id:${field}`] }, conn));
    return { value };
  },

  // Allergy list and medical history: clinical rights only.
  async updateMedicalHistory(actor, id, input) {
    await requirePermission(actor, "PATIENT.CLINICAL.EDIT");
    const data = medicalHistorySchema.parse(input);
    const before = await loadPatient(actor, id);
    await withTransaction(async (conn) => {
      await patientRepository.updateMedicalHistory(id, data.medicalHistory, actor.id, conn);
      await audit(actor, conn, { eventType: "PATIENT_HISTORY_UPDATED", entityId: Number(id), summary: `Medical history of ${before.uhid} updated`, newValues: { changedFields: "medicalHistory" } });
    });
  },

  async addAllergy(actor, patientId, input) {
    await requirePermission(actor, "PATIENT.CLINICAL.EDIT");
    const data = allergySchema.parse(input);
    const patient = await loadPatient(actor, patientId);
    return withTransaction(async (conn) => {
      const id = await detailRepository.insertAllergy({ patientId: Number(patientId), ...data, notedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "PATIENT_ALLERGY_ADDED", entityId: Number(patientId), summary: `Allergy added for ${patient.uhid}`, newValues: { allergyId: id, severity: data.severity } });
      return { id };
    });
  },

  // Edit or deactivate (isActive false = resolved). The row stays.
  async updateAllergy(actor, patientId, allergyId, input) {
    await requirePermission(actor, "PATIENT.CLINICAL.EDIT");
    const data = updateAllergySchema.parse(input);
    const patient = await loadPatient(actor, patientId);
    const allergy = await detailRepository.getAllergy(allergyId);
    if (!allergy || allergy.patientId !== Number(patientId)) throw new AppError("Allergy not found.", { code: "ALLERGY_NOT_FOUND", status: 404 });
    await withTransaction(async (conn) => {
      await detailRepository.updateAllergy(allergyId, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: allergy.isActive && !data.isActive ? "PATIENT_ALLERGY_DEACTIVATED" : !allergy.isActive && data.isActive ? "PATIENT_ALLERGY_REACTIVATED" : "PATIENT_ALLERGY_UPDATED",
        entityId: Number(patientId),
        summary: `Allergy of ${patient.uhid} ${allergy.isActive && !data.isActive ? "deactivated" : !allergy.isActive && data.isActive ? "reactivated" : "updated"}`,
        newValues: { allergyId: Number(allergyId), isActive: data.isActive },
      });
    });
  },

  async setActive(actor, id, input) {
    await requirePermission(actor, "PATIENT.DEACTIVATE");
    const data = setActiveSchema.parse(input);
    const patient = await loadPatient(actor, id);
    if (patient.isActive === data.isActive) return;
    await withTransaction(async (conn) => {
      await patientRepository.setActive(id, data.isActive, actor.id, conn);
      await audit(actor, conn, {
        eventType: data.isActive ? "PATIENT_REACTIVATED" : "PATIENT_DEACTIVATED",
        entityId: Number(id),
        summary: `Patient ${patient.uhid} ${data.isActive ? "reactivated" : "deactivated"}`,
        newValues: { reason: data.reason ?? null },
      });
    });
  },

  // The photograph: a plain upload kept in protected storage like profile pictures (no file engine). Its own right.
  async setPhoto(actor, id, file) {
    await requirePermission(actor, "PATIENT.PHOTO.EDIT");
    const patient = await loadPatient(actor, id);
    if (!file || typeof file.arrayBuffer !== "function") throw errors.validation("Choose a photo to upload.");
    if (file.size > MAX_PHOTO_BYTES) throw errors.validation("The photo is too large. Choose one under 1 MB.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = detectPhotoExtension(bytes);
    if (!ext) throw errors.validation("Use a JPG, PNG or WebP photo.");

    const fileName = `${patient.id}-${randomBytes(8).toString("hex")}.${ext}`;
    await savePatientPhoto(fileName, bytes);
    try {
      await withTransaction(async (conn) => {
        await patientRepository.setPhotoFileName(patient.id, fileName, actor.id, conn);
        await audit(actor, conn, { eventType: "PATIENT_PHOTO_CHANGED", entityId: patient.id, summary: `Photo of ${patient.uhid} changed` });
      });
    } catch (error) {
      await removePatientPhoto(fileName);
      throw error;
    }
    if (patient.photoFileName) await removePatientPhoto(patient.photoFileName);
    return { fileName };
  },

  async removePhoto(actor, id) {
    await requirePermission(actor, "PATIENT.PHOTO.EDIT");
    const patient = await loadPatient(actor, id);
    if (!patient.photoFileName) return;
    await withTransaction(async (conn) => {
      await patientRepository.setPhotoFileName(patient.id, null, actor.id, conn);
      await audit(actor, conn, { eventType: "PATIENT_PHOTO_REMOVED", entityId: patient.id, summary: `Photo of ${patient.uhid} removed` });
    });
    await removePatientPhoto(patient.photoFileName);
  },

  // { bytes, mime } or null when there is no photo. Same right as opening the record.
  async readPhoto(actor, id) {
    await requirePermission(actor, "PATIENT.VIEW");
    const patient = await loadPatient(actor, id);
    if (!patient.photoFileName) return null;
    const bytes = await readPatientPhoto(patient.photoFileName);
    if (!bytes) return null;
    return { bytes, mime: MIME_BY_EXT[patient.photoFileName.split(".").pop()] };
  },

  // One bounded page. An empty search browses the newest registrations.
  async search(actor, input) {
    await requirePermission(actor, "PATIENT.VIEW");
    const { q, status, page } = searchSchema.parse(input ?? {});
    const parsed = parseSearchText(q);
    if (parsed.kind === "TOO_SHORT") throw errors.validation(parsed.message);

    const result = await patientRepository.searchPatients({
      campusId: actor.activeCampusId,
      uhid: parsed.kind === "UHID" ? parsed.uhid : null,
      mobilePrefix: parsed.kind === "MOBILE" || parsed.kind === "NUMBER" ? parsed.mobilePrefix : null,
      uhidNumber: parsed.kind === "NUMBER" ? parsed.uhidNumber : null,
      nameTokens: parsed.kind === "NAME" ? parsed.nameTokens : [],
      isActive: status === "all" ? null : status === "active",
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    });
    return { items: result.rows, total: result.total, page, pageSize: PAGE_SIZE };
  },

  // The present address of a patient as one line, for the billing desk's patient card (View right and campus checked; nothing else is returned).
  async addressLine(actor, id) {
    await requirePermission(actor, "PATIENT.VIEW");
    const patient = await loadPatient(actor, id);
    const a = await detailRepository.getCurrentAddress(patient.id);
    if (!a) return null;
    const place = [a.line1, a.line2, a.city, a.district, a.state].filter(Boolean).join(", ");
    return [place, a.pincode].filter(Boolean).join(" - ") || null;
  },

  // The whole record. Opening it is itself audited (medical data, CLAUDE.md rule 3).
  async get(actor, id) {
    await requirePermission(actor, "PATIENT.VIEW");
    const patient = await loadPatient(actor, id);
    const [address, contacts, everyAllergy] = await Promise.all([
      detailRepository.getCurrentAddress(patient.id),
      detailRepository.listContacts(patient.id),
      detailRepository.listAllergies(patient.id, { activeOnly: false }),
    ]);
    const allergies = everyAllergy.filter((a) => a.isActive);
    const resolvedAllergies = everyAllergy.filter((a) => !a.isActive);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType: "PATIENT_VIEWED", entityType: "patients",
      entityId: patient.id, summary: `Patient ${patient.uhid} opened`,
    });
    return { patient, address, contacts, allergies, resolvedAllergies };
  },
};
