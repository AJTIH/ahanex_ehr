import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { PAGE_SIZE, pageWindow, parsePage, parsePageSize } from "@/lib/pagination";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as visitRepository from "@/features/visit/repositories/visitRepository";
import * as assessmentRepository from "@/features/assessment/repositories/assessmentRepository";
import { allergyBrief } from "@/features/assessment/rules/assessment-rules";
import { assessmentSchema, completeAssessmentSchema } from "@/features/assessment/validations/assessment-validation";

// The one owner of OP initial assessments (the nursing assessment before the doctor sees the patient) and their complaint lines.
// This is sensitive medical data: every read is audited, and every audit row names the assessment and the FIELDS that changed, never the
// clinical values. Order inside every write: permission -> validate -> business rules -> one transaction (write + audit).
//   IN_PROGRESS: saved as often as needed.
//   COMPLETED:   the nurse says the assessment is done. It can still be corrected while the visit is BOOKED; once the visit is completed
//                (or cancelled) the record is read only.

const visitNotFound = () => new AppError("Visit not found.", { code: "VISIT_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "initial_assessments", ...entry }, conn);
}

async function loadVisit(actor, visitId) {
  const visit = await visitRepository.getVisit(visitId);
  if (!visit || visit.campusId !== Number(actor.activeCampusId)) throw visitNotFound();
  return visit;
}

// The names of the fields that changed (never their values).
function changedFields(before, data) {
  if (!before) return assessmentRepository.FIELD_NAMES.filter((name) => data[name] !== null && data[name] !== false && data[name] !== "UNKNOWN");
  return assessmentRepository.FIELD_NAMES.filter((name) => (before[name] ?? null) !== (data[name] ?? null));
}

// Whether this user may fill the assessment of this visit now: the right, and a visit that is still booked.
const canFill = (actor, visit) => hasPermission(actor, "OPD.ASSESS.ADD") && visit.status === "BOOKED";

export const assessmentService = {
  // Today's visits and where each assessment stands.
  // One page at a time: `input.size` (rows that fit the window, 5..100) and `input.page` come from the page's ?query.
  async queue(actor, input = {}) {
    await requirePermission(actor, "OPD.ASSESS.VIEW");
    const today = todayInClinic();
    const asked = String(input.date ?? "");
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(`${asked}T00:00:00Z`)) && new Date(`${asked}T00:00:00Z`).toISOString().slice(0, 10) === asked;
    const date = valid ? asked : today;
    const pageSize = input.size ? parsePageSize(input.size) : PAGE_SIZE;
    const { limit, offset } = pageWindow(input.page, pageSize);
    const [visits, counts] = await Promise.all([
      assessmentRepository.listQueue(actor.activeCampusId, date, { limit, offset }),
      assessmentRepository.countQueueByStatus(actor.activeCampusId, date),
    ]);
    const total = counts.NOT_STARTED + counts.IN_PROGRESS + counts.COMPLETED;
    return { date, today, canWork: hasPermission(actor, "OPD.ASSESS.ADD"), visits, counts, total, page: parsePage(input.page), pageSize, sized: Boolean(input.size) };
  },

  // The record of one visit: the visit, the patient, the assessment (null until first saved) and what the user may do. Reading it is audited.
  async get(actor, visitId) {
    await requirePermission(actor, "OPD.ASSESS.VIEW");
    const visit = await loadVisit(actor, visitId);
    const patient = await patientRepository.getPatientById(visit.patientId);
    if (!patient) throw visitNotFound();
    const assessment = await assessmentRepository.getByVisit(visit.id);
    const complaints = assessment ? await assessmentRepository.listComplaints(assessment.id) : [];
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "ASSESSMENT_VIEWED",
      entityType: "initial_assessments",
      entityId: assessment?.id ?? null,
      summary: `Initial assessment of visit ${visit.visitNo} opened`,
    });
    const canEdit = canFill(actor, visit);
    let readOnlyReason = null;
    if (!canEdit) {
      if (!hasPermission(actor, "OPD.ASSESS.ADD")) readOnlyReason = "You do not have the right to fill assessments.";
      else if (visit.status === "CANCELLED") readOnlyReason = "This visit is cancelled.";
      else readOnlyReason = "The consultation of this visit is completed, so the assessment is read only.";
    }
    const vitalHistory = await assessmentRepository.listVitalHistory(visit.patientId, { excludeVisitId: visit.id });
    // The history entered at an earlier visit, offered only while this visit's own history is still empty.
    const hasOwnHistory = Boolean(assessment) && assessmentRepository.HISTORY_FIELDS.some((name) => Boolean(assessment[name]));
    const previousHistory = canEdit && !hasOwnHistory ? await assessmentRepository.latestMedicalHistory(visit.patientId, { excludeVisitId: visit.id }) : null;
    return { visit, patient, assessment: assessment ? { ...assessment, complaints } : null, vitalHistory, previousHistory, canEdit, readOnlyReason };
  },

  // The allergies ever recorded for a patient (from their latest verified assessment), so every visit's screens can warn about them.
  // Safety information: a nurse (assessment View) or a doctor (consultation View) may read it. null when none are on record.
  async knownAllergies(actor, patientId) {
    if (!hasPermission(actor, "OPD.ASSESS.VIEW") && !hasPermission(actor, "OPD.CONSULT.VIEW")) await requirePermission(actor, "OPD.ASSESS.VIEW");
    const record = await assessmentRepository.latestRecordedAllergies(patientId);
    if (!record) return null;
    const brief = allergyBrief(record);
    return { lines: brief.lines, reaction: brief.reaction, recordedAt: record.recordedAt, fields: record };
  },

  // The assessment of a visit for another screen (the consultation): null until one has been saved. Needs the View right; the read is audited.
  async summaryForVisit(actor, visitId) {
    await requirePermission(actor, "OPD.ASSESS.VIEW");
    const visit = await loadVisit(actor, visitId);
    const assessment = await assessmentRepository.getByVisit(visit.id);
    if (!assessment) return null;
    const complaints = await assessmentRepository.listComplaints(assessment.id);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "ASSESSMENT_VIEWED",
      entityType: "initial_assessments",
      entityId: assessment.id,
      summary: `Initial assessment of visit ${visit.visitNo} read from the consultation`,
    });
    return { ...assessment, complaints };
  },

  // The medicine master (active items) for the allergy window: only the names a nurse picks from.
  async medicineOptions(actor) {
    await requirePermission(actor, "OPD.ASSESS.ADD");
    const items = await masterRepository.listItems(actor.activeCampusId, { activeOnly: true });
    return items.map((i) => ({ id: i.id, name: i.name }));
  },

  // Saves the assessment of a visit (creating it on the first save). `complete: true` also marks it completed.
  async save(actor, visitId, input, { complete = false } = {}) {
    await requirePermission(actor, "OPD.ASSESS.ADD");
    const data = (complete ? completeAssessmentSchema : assessmentSchema).parse(input);
    const visit = await loadVisit(actor, visitId);
    if (visit.status === "CANCELLED") throw errors.validation("This visit is cancelled.");
    if (visit.status !== "BOOKED") throw errors.validation("The consultation of this visit is completed, so the assessment can no longer be changed.");
    return withTransaction(async (conn) => {
      await visitRepository.lockVisit(visit.id, conn); // two first saves of one visit queue up here
      let assessment = await assessmentRepository.getByVisitForUpdate(visit.id, conn);
      const created = !assessment;
      if (!assessment) {
        const id = await assessmentRepository.insertAssessment({ campusId: actor.activeCampusId, visitId: visit.id, patientId: visit.patientId, createdBy: actor.id }, conn);
        assessment = await assessmentRepository.getByVisitForUpdate(visit.id, conn);
        if (!assessment || assessment.id !== id) throw errors.conflict("This assessment was just started. Open it again.");
      }
      // Ticking "verified" records who and when; unticking clears it. An unchanged tick keeps the original verifier.
      const wasVerified = assessment.allergyVerifiedBy !== null;
      const answersChanged = ["allergyDrug", "allergyFood", "allergyOther"].some((k) => assessment[k] !== data[k]);
      const verifiedBy = data.allergyVerified && (!wasVerified || answersChanged) ? actor.id : null;
      const clearVerified = !data.allergyVerified && wasVerified;
      await assessmentRepository.updateFields(assessment.id, data, actor.id, { verifiedBy, clearVerified }, conn);
      await assessmentRepository.replaceComplaints(assessment.id, data.complaints, conn);
      if (complete && assessment.status === "IN_PROGRESS") {
        if (!(await assessmentRepository.markCompleted(assessment.id, actor.id, conn))) throw errors.conflict("This assessment was just completed by someone else.");
      }
      await audit(actor, conn, {
        eventType: complete ? "ASSESSMENT_COMPLETED" : created ? "ASSESSMENT_STARTED" : "ASSESSMENT_SAVED",
        entityId: assessment.id,
        summary: complete ? `Initial assessment of visit ${visit.visitNo} completed` : `Initial assessment of visit ${visit.visitNo} saved`,
        newValues: { visitId: visit.id, changed: changedFields(created ? null : assessment, data), complaintCount: data.complaints.length, allergyVerified: data.allergyVerified },
      });
      return { id: assessment.id, visitId: visit.id, savedAt: new Date().toISOString() };
    });
  },
};
