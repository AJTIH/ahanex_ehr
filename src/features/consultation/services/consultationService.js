import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as visitRepository from "@/features/visit/repositories/visitRepository";
import { visitService } from "@/features/visit/services/visitService";
import { HISTORY_LIMIT } from "@/features/consultation/constants/consultation-constants";
import * as consultationRepository from "@/features/consultation/repositories/consultationRepository";
import { addendumSchema, completeConsultationSchema, consultationSchema } from "@/features/consultation/validations/consultation-validation";

// The one owner of consultations, their diagnoses, prescription lines and addenda. This is sensitive medical data: every read is audited,
// and every audit row names the consultation and the FIELDS that changed, never the clinical text. Order inside every write:
// permission -> validate -> business rules -> one transaction (write + audit).
//   IN_PROGRESS: the doctor of the visit saves a draft as often as needed.
//   COMPLETED:   locked. The visit becomes COMPLETED in the same transaction. A correction is an addendum, never an edit.

const notFound = () => new AppError("Consultation not found.", { code: "CONSULTATION_NOT_FOUND", status: 404 });
const visitNotFound = () => new AppError("Visit not found.", { code: "VISIT_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "consultations", ...entry }, conn);
}

// The doctor row this login is linked to (the doctors master), or null.
async function myDoctorId(actor) {
  return doctorRepository.findByUserId(actor.id);
}

async function loadVisit(actor, visitId) {
  const visit = await visitRepository.getVisit(visitId);
  if (!visit || visit.campusId !== Number(actor.activeCampusId)) throw visitNotFound();
  return visit;
}

// Only the doctor the visit is booked with works on its consultation.
async function assertOwnDoctor(actor, doctorId) {
  const mine = await myDoctorId(actor);
  if (!mine || mine !== Number(doctorId)) throw errors.forbidden("Only the doctor of this visit can work on its consultation.");
}

const SCALARS = ["chiefComplaint", "clinicalNotes", "advice", "followUpDate", "bpSystolic", "bpDiastolic", "pulse", "temperatureC", "spo2", "weightKg", "heightCm"];
// The names of the fields that changed (never their values).
const changedFields = (before, data) => SCALARS.filter((k) => (before[k] ?? null) !== (data[k] ?? null));

// Gives each prescription line its item (for a medicine picked from the master): the name is taken from the item as it is now, so a later
// rename does not change an old prescription. A typed medicine keeps its name and no item.
async function resolvePrescriptions(actor, lines) {
  const ids = [...new Set(lines.map((l) => l.itemId).filter((v) => v !== null))];
  const items = new Map();
  for (const id of ids) {
    const item = await masterRepository.getItem(id);
    if (!item || item.campusId !== Number(actor.activeCampusId)) throw errors.validation("A medicine on the prescription was not found.");
    items.set(id, item);
  }
  return lines.map((l) => (l.itemId === null ? l : { ...l, medicineName: items.get(l.itemId).name }));
}

// The consultation with its lists, for the record page and the history.
async function assemble(consultation) {
  const [diagnoses, prescriptions, addenda] = await Promise.all([
    consultationRepository.listDiagnoses(consultation.id),
    consultationRepository.listPrescriptions(consultation.id),
    consultationRepository.listAddenda(consultation.id),
  ]);
  return { ...consultation, diagnoses, prescriptions, addenda };
}

async function saveContent(actor, conn, consultation, data) {
  const prescriptions = await resolvePrescriptions(actor, data.prescriptions);
  await consultationRepository.updateFields(consultation.id, data, actor.id, conn);
  await consultationRepository.replaceDiagnoses(consultation.id, data.diagnoses, conn);
  await consultationRepository.replacePrescriptions(consultation.id, prescriptions, conn);
  return prescriptions;
}

// A follow-up cannot be before the visit.
async function checkFollowUp(consultation, data, conn) {
  if (data.followUpDate === null) return;
  const visit = await visitRepository.getVisit(consultation.visitId, conn);
  if (visit && data.followUpDate < visit.visitDate) throw errors.validation("The follow-up date cannot be before the visit.");
}

export const consultationService = {
  // The day's queue. A doctor sees own visits; someone who only reads (no doctor login) sees every doctor's visits of the day.
  async queue(actor) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    const doctorId = await myDoctorId(actor);
    const date = todayInClinic();
    const visits = await consultationRepository.listQueue(actor.activeCampusId, date, doctorId);
    return { date, ownDoctorId: doctorId, canWork: Boolean(doctorId) && hasPermission(actor, "OPD.CONSULT.ADD"), visits };
  },

  // The medicines a doctor can pick from (the item master, active items only).
  async prescribableItems(actor) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const items = await masterRepository.listItems(actor.activeCampusId, { activeOnly: true });
    return items.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit }));
  },

  // Opens (or returns) the consultation of a visit for its doctor. Only a booked visit of today can be started.
  async start(actor, visitId) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const visit = await loadVisit(actor, visitId);
    await assertOwnDoctor(actor, visit.doctorId);
    const existing = await consultationRepository.getByVisit(visit.id);
    if (existing) return { id: existing.id, visitId: visit.id };
    if (visit.status !== "BOOKED") throw errors.validation(visit.status === "CANCELLED" ? "This visit is cancelled." : "This visit is already completed.");
    if (visit.visitDate !== todayInClinic()) throw errors.validation("Only a visit of today can be started.");
    return withTransaction(async (conn) => {
      let id;
      try {
        id = await consultationRepository.insertConsultation({ campusId: actor.activeCampusId, visitId: visit.id, patientId: visit.patientId, doctorId: visit.doctorId, createdBy: actor.id }, conn);
      } catch (error) {
        if (error?.code === "ER_DUP_ENTRY") throw errors.conflict("This consultation was just started. Open it again.");
        throw error;
      }
      await audit(actor, conn, { eventType: "CONSULTATION_STARTED", entityId: id, summary: `Consultation started for visit ${visit.visitNo}`, newValues: { visitId: visit.id, doctorId: visit.doctorId } });
      return { id, visitId: visit.id };
    });
  },

  // The record of one visit: the consultation (null until started), what the user may do with it, and the visit. Reading it is audited.
  async get(actor, visitId) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    const visit = await loadVisit(actor, visitId);
    const consultation = await consultationRepository.getByVisit(visit.id);
    const mine = await myDoctorId(actor);
    const isOwner = Boolean(mine) && mine === visit.doctorId;
    const canWork = isOwner && hasPermission(actor, "OPD.CONSULT.ADD");
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "CONSULTATION_VIEWED",
      entityType: "consultations",
      entityId: consultation?.id ?? null,
      summary: `Consultation of visit ${visit.visitNo} opened`,
    });
    const canStart = canWork && !consultation && visit.status === "BOOKED" && visit.visitDate === todayInClinic();
    // Why a visit with no consultation cannot be started by this user (shown instead of a bare "nothing recorded"); null when it can be.
    let startBlockedReason = null;
    if (!consultation && !canStart) {
      if (!mine) startBlockedReason = "Your login is not linked to a doctor, so you cannot start consultations.";
      else if (!isOwner) startBlockedReason = `Only ${visit.doctorName} can start this consultation.`;
      else if (!hasPermission(actor, "OPD.CONSULT.ADD")) startBlockedReason = "You do not have the right to start consultations.";
      else if (visit.status !== "BOOKED") startBlockedReason = `This visit is ${String(visit.status).toLowerCase().replace(/_/g, " ")}, so it cannot be started.`;
      else startBlockedReason = "A consultation can only be started on the day of the visit.";
    }
    return {
      visit,
      consultation: consultation ? await assemble(consultation) : null,
      startBlockedReason,
      canStart,
      canEdit: canWork && consultation?.status === "IN_PROGRESS",
      canAddendum: Boolean(consultation) && consultation.status === "COMPLETED" && hasPermission(actor, "OPD.ADDENDUM.ADD"),
    };
  },

  // What the printed prescription shows: the patient, the doctor, the diagnoses, the medicines, the advice and the follow-up. Only after the
  // consultation is completed (a draft is never handed to a patient). Reading it is audited.
  async prescriptionDocument(actor, visitId) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    const visit = await loadVisit(actor, visitId);
    const consultation = await consultationRepository.getByVisit(visit.id);
    if (!consultation) throw errors.validation("No consultation has been recorded for this visit.");
    if (consultation.status !== "COMPLETED") throw errors.validation("The prescription can be printed after the consultation is completed.");
    const [full, doctor, patient] = await Promise.all([assemble(consultation), doctorRepository.getDoctor(visit.doctorId), patientRepository.getPatientById(visit.patientId)]);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "PRESCRIPTION_VIEWED",
      entityType: "consultations",
      entityId: consultation.id,
      summary: `Prescription of visit ${visit.visitNo} opened for printing`,
    });
    return { visit, doctor, patient, diagnoses: full.diagnoses, prescriptions: full.prescriptions, advice: full.advice, followUpDate: full.followUpDate, completedAt: full.completedAt };
  },

  // The patient's earlier completed consultations, for the doctor reading the history while seeing the patient.
  async history(actor, patientId, { excludeVisitId = 0 } = {}) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    return consultationRepository.listHistory(patientId, { excludeVisitId, limit: HISTORY_LIMIT });
  },

  // Saves the draft. The lists are replaced as a whole. Only the visit's doctor, only while the consultation is in progress.
  async saveDraft(actor, consultationId, input) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const data = consultationSchema.parse(input);
    return withTransaction(async (conn) => {
      const consultation = await consultationRepository.getByIdForUpdate(consultationId, conn);
      if (!consultation || consultation.campusId !== Number(actor.activeCampusId)) throw notFound();
      await assertOwnDoctor(actor, consultation.doctorId);
      if (consultation.status !== "IN_PROGRESS") throw errors.validation("This consultation is completed and locked. Add an addendum instead.");
      await checkFollowUp(consultation, data, conn);
      const prescriptions = await saveContent(actor, conn, consultation, data);
      await audit(actor, conn, {
        eventType: "CONSULTATION_SAVED",
        entityId: consultation.id,
        summary: "Consultation draft saved",
        newValues: { changed: changedFields(consultation, data), diagnosisCount: data.diagnoses.length, prescriptionCount: prescriptions.length },
      });
      return { id: consultation.id, savedAt: new Date().toISOString() };
    });
  },

  // Saves and completes in one step: the record is locked and the visit becomes COMPLETED.
  async complete(actor, consultationId, input) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const data = completeConsultationSchema.parse(input);
    return withTransaction(async (conn) => {
      const consultation = await consultationRepository.getByIdForUpdate(consultationId, conn);
      if (!consultation || consultation.campusId !== Number(actor.activeCampusId)) throw notFound();
      await assertOwnDoctor(actor, consultation.doctorId);
      if (consultation.status !== "IN_PROGRESS") throw errors.validation("This consultation is already completed.");
      await checkFollowUp(consultation, data, conn);
      const prescriptions = await saveContent(actor, conn, consultation, data);
      if (!(await consultationRepository.markCompleted(consultation.id, actor.id, conn))) throw errors.conflict("This consultation was just completed by someone else.");
      if (!(await visitService.markCompleted(conn, consultation.visitId))) throw errors.conflict("The visit is no longer booked (it may have been cancelled).");
      await audit(actor, conn, {
        eventType: "CONSULTATION_COMPLETED",
        entityId: consultation.id,
        summary: "Consultation completed and locked",
        newValues: { visitId: consultation.visitId, changed: changedFields(consultation, data), diagnosisCount: data.diagnoses.length, prescriptionCount: prescriptions.length, hasFollowUp: data.followUpDate !== null },
      });
      return { id: consultation.id, visitId: consultation.visitId };
    });
  },

  // A dated note on a completed consultation. Append-only.
  async addAddendum(actor, consultationId, input) {
    await requirePermission(actor, "OPD.ADDENDUM.ADD");
    const data = addendumSchema.parse(input);
    return withTransaction(async (conn) => {
      const consultation = await consultationRepository.getByIdForUpdate(consultationId, conn);
      if (!consultation || consultation.campusId !== Number(actor.activeCampusId)) throw notFound();
      if (consultation.status !== "COMPLETED") throw errors.validation("An addendum can only be added to a completed consultation.");
      const id = await consultationRepository.insertAddendum({ consultationId: consultation.id, note: data.note, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "CONSULTATION_ADDENDUM_ADDED", entityId: consultation.id, summary: "Addendum added to a consultation", newValues: { addendumId: id } });
      return { id };
    });
  },
};
