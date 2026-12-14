import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as ipInpatientRepository from "@/features/ip-inpatient/repositories/ipInpatientRepository";
import { inpatientFilterSchema } from "@/features/ip-inpatient/validations/ip-inpatient-validation";

// The ward view: the patients now admitted, by nursing station and doctor, and one patient's file. Read-only; the pages the file links to do their own checks.
export const INPATIENT_PAGE_SIZE = 25;

// The right each page of the patient file needs; a link is shown only when the user holds it.
const FILE_LINKS = {
  chart: "IP.CHART.ACCESS",
  medication: "IP.MEDICINE.ACCESS",
  services: "IP.SERVICE.ACCESS",
  investigations: "IP.INVEST.ACCESS",
  medicines: "IP.MEDICINE.ACCESS",
  rent: "IP.ROOMRENT.ACCESS",
  discharge: "IP.DISCHARGESUM.ACCESS",
  details: "IP.ADMISSION.ACCESS",
};

export const ipInpatientService = {
  // The Nursing Station dashboard: the day's figures and the patients of each station. Counts only, no patient data.
  async overview(actor) {
    await requirePermission(actor, "IP.INPATIENT.VIEW");
    const campusId = actor.activeCampusId;
    const [figures, { stations, withoutStation }] = await Promise.all([ipInpatientRepository.dayFigures(campusId, todayInClinic()), ipInpatientRepository.stationCounts(campusId)]);
    return { figures, stations, withoutStation };
  },

  // One page of the Inpatient list. Bad filter values are ignored. Reading the list is not audited (names and numbers only, like the bed board).
  async list(actor, rawFilters = {}) {
    await requirePermission(actor, "IP.INPATIENT.VIEW");
    const filters = inpatientFilterSchema.parse(rawFilters ?? {});
    const campusId = actor.activeCampusId;
    const [{ rows, total }, stations, doctors] = await Promise.all([
      ipInpatientRepository.listInpatients(campusId, filters, { limit: INPATIENT_PAGE_SIZE, offset: (filters.page - 1) * INPATIENT_PAGE_SIZE }),
      ipInpatientRepository.listActiveStations(campusId),
      ipInpatientRepository.listDoctorsWithInpatients(campusId),
    ]);
    const now = Date.now();
    const dayNo = (iso) => Math.max(1, Math.ceil((now - new Date(iso).getTime()) / 86400000));
    return { rows: rows.map((r) => ({ ...r, dayNo: dayNo(r.admittedAt) })), total, page: filters.page, pageSize: INPATIENT_PAGE_SIZE, filters, stations, doctors };
  },

  // One patient's file: only a patient who is still admitted, in this campus. Opening it is audited.
  async file(actor, admissionId) {
    await requirePermission(actor, "IP.INPATIENT.VIEW");
    const id = Number(admissionId);
    const patient = Number.isInteger(id) && id > 0 ? await ipInpatientRepository.getInpatient(actor.activeCampusId, id) : null;
    if (!patient || patient.status !== "ADMITTED") throw errors.notFound("Inpatient not found.");
    const rights = Object.fromEntries(Object.entries(FILE_LINKS).map(([key, code]) => [key, hasPermission(actor, code)]));
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType: "IP_PATIENT_FILE_OPENED", entityType: "ip_admissions", entityId: patient.admissionId, summary: `Patient file of ${patient.ipNo} opened` });
    return { patient, rights };
  },
};
