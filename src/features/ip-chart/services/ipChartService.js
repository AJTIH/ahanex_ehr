import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { fallRiskFrom } from "@/features/assessment/rules/assessment-rules";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import * as ipChartRepository from "@/features/ip-chart/repositories/ipChartRepository";
import { CHART_SECTIONS, SECTION_ORDER, getSection } from "@/features/ip-chart/constants/chart-sections";
import { closeSchema, entrySchemas } from "@/features/ip-chart/validations/chart-validation";

// The one owner of the clinical chart entries of an admission (vitals, intake and output, rounds, nursing notes, care plan, wound care, diet, fall risk,
// handover). Reading the chart needs IP.CHART.VIEW; each section's entries need that section's own right. Entries are only added (and closed); a wrong entry
// is corrected with a new one. Nothing is written for an admission that is not standing. Every write is audited with the section and the entry, never the
// clinical text.

const sectionNotFound = () => new AppError("Chart section not found.", { code: "CHART_SECTION_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

const toDatetime = (instant) => instant.toISOString().replace("T", " ").slice(0, 23);

// The admission of this campus the chart belongs to; a missing or another campus's admission does not exist for this user.
async function loadAdmission(actor, admissionId) {
  const admission = await ipAdmissionService.admissionForChart(actor, admissionId);
  if (!admission) throw new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });
  return admission;
}

// When the entry happened: the date and time the user gave (on the clinic's clock) or now; never before the admission, never in the future.
function recordedAtOf(section, data, admission) {
  if (!section.timed || data.recordedDate === null || data.recordedDate === undefined) return new Date();
  const at = new Date(`${data.recordedDate}T${data.recordedTime}:00+05:30`);
  if (Number.isNaN(at.getTime())) throw errors.validation("Enter a valid date and time.");
  if (at.getTime() > Date.now() + 5 * 60 * 1000) throw errors.validation("The time cannot be in the future.");
  if (at.getTime() < new Date(admission.admittedAt).getTime()) throw errors.validation("The time cannot be before the admission.");
  return at;
}

export const ipChartService = {
  // The whole chart: the admission, every section's entries, what the user may add, the bed, and (when there is one) the nursing assessment of the OP visit
  // the patient came from. Reading it is audited.
  async get(actor, admissionId) {
    await requirePermission(actor, "IP.CHART.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const entries = {};
    await Promise.all(
      SECTION_ORDER.map(async (key) => {
        entries[key] = await ipChartRepository.listEntries(CHART_SECTIONS[key], admission.id);
      }),
    );
    let sourceAssessment = null;
    if (admission.visitId && hasPermission(actor, "OPD.ASSESS.VIEW")) {
      try {
        sourceAssessment = await assessmentService.summaryForVisit(actor, admission.visitId);
      } catch (error) {
        if (error?.code !== "FORBIDDEN") throw error;
      }
    }
    const bed = await ipBedService.forAdmission(admission.id);
    const standing = admission.status === "ADMITTED";
    const rights = Object.fromEntries(SECTION_ORDER.map((key) => [key, { add: standing && hasPermission(actor, CHART_SECTIONS[key].right) }]));
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType: "IP_CHART_VIEWED", entityType: "ip_admissions", entityId: admission.id, summary: `Clinical chart of ${admission.ipNo} opened` });
    return { admission, entries, rights, bed, sourceAssessment, today: todayInClinic() };
  },

  // Adds one entry to a section. The section's own right, a standing admission, and the section's validation.
  async add(actor, admissionId, sectionKey, input) {
    const section = getSection(sectionKey);
    if (!section) throw sectionNotFound();
    await requirePermission(actor, section.right);
    const data = entrySchemas[section.key].parse(input);
    const admission = await loadAdmission(actor, admissionId);
    if (admission.status !== "ADMITTED") throw errors.validation("The chart of a cancelled admission cannot be changed.");
    const recordedAt = recordedAtOf(section, data, admission);

    let doctorId = null;
    if (section.doctor) {
      doctorId = await doctorRepository.findByUserId(actor.id);
      if (!doctorId) throw errors.forbidden("Your login is not linked to a doctor, so you cannot write a round.");
    }
    const derived = {};
    if (section.key === "fallRisk") derived.riskLevel = fallRiskFrom([data.fallHistory, data.walkingDifficulty, data.dizziness, data.needsAssistance].filter(Boolean).length);

    return withTransaction(async (conn) => {
      const id = await ipChartRepository.insertEntry(section, { campusId: actor.activeCampusId, admissionId: admission.id, recordedAt: toDatetime(recordedAt), createdBy: actor.id, doctorId, values: data, derived }, conn);
      await audit(actor, conn, { eventType: "IP_CHART_ENTRY_ADDED", entityType: section.table, entityId: id, summary: `${section.title}: ${section.noun} added to ${admission.ipNo}`, newValues: { admissionId: admission.id, section: section.key } });
      return { id };
    });
  },

  // Ends a closable entry (a diet order, a care-plan item) with an optional note.
  async close(actor, admissionId, sectionKey, entryId, input) {
    const section = getSection(sectionKey);
    if (!section || !section.closable) throw sectionNotFound();
    await requirePermission(actor, section.right);
    const data = closeSchema.parse(input ?? {});
    const admission = await loadAdmission(actor, admissionId);
    if (admission.status !== "ADMITTED") throw errors.validation("The chart of a cancelled admission cannot be changed.");
    return withTransaction(async (conn) => {
      if (!(await ipChartRepository.closeEntry(section, { admissionId: admission.id, id: Number(entryId), userId: actor.id, note: data.note }, conn))) throw errors.conflict("That entry is not open any more.");
      await audit(actor, conn, { eventType: "IP_CHART_ENTRY_CLOSED", entityType: section.table, entityId: Number(entryId), summary: `${section.title}: ${section.noun} ${section.closable.doneLabel.toLowerCase()} on ${admission.ipNo}`, newValues: { admissionId: admission.id, section: section.key } });
      return { id: Number(entryId) };
    });
  },
};
