import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { resolveFee, todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as feeRepository from "@/features/consultation-fee/repositories/feeRepository";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import * as ipVisitRepository from "@/features/ip-visit/repositories/ipVisitRepository";
import { DIRECT_FEES } from "@/features/ip-visit/constants/visit-constants";
import { visitSummary, visitsByDay } from "@/features/ip-visit/rules/visit-rules";
import { visitCategorySchema } from "@/features/ip-visit/validations/visit-validation";

// The Visit entry screen's reads and the visit-category setting. The visits themselves are saved and cancelled by ipServiceService.

// { [doctorId]: { NEW: "300.00" | null, REVISIT: ... } }: what the fee master says today for each doctor and this patient's category.
function feeMap(rows, doctors, categoryId, onDate) {
  return Object.fromEntries(
    doctors.map((d) => [d.id, Object.fromEntries(Object.values(DIRECT_FEES).map((f) => [f.value, resolveFee(rows, { feeType: f.feeType, doctorId: d.id, categoryId, onDate })?.amount ?? null]))]),
  );
}

export const ipVisitService = {
  // The patient number (IP no or UHID) -> the standing admission, the form's pickers and the visits so far. { found: false } when nobody has it.
  async byNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.VISIT.VIEW");
    const campusId = actor.activeCampusId;
    const number = String(rawNumber ?? "").trim().toUpperCase().slice(0, 30);
    if (!number) return { found: false };
    const match = await ipServiceRepository.findStandingByNumber(campusId, number);
    if (!match) return { found: false };

    const today = todayInClinic();
    const [admission, patient, categoryId, lines, procedures, categoryIds, doctorList, fees] = await Promise.all([
      ipServiceRepository.getAdmissionForService(match.id),
      ipServiceRepository.getPatientForSlip(match.id),
      ipServiceRepository.getPatientCategory(match.id),
      ipVisitRepository.listVisitLines(campusId, match.id),
      procedureRepository.listProcedures(campusId, { activeOnly: true }),
      ipVisitRepository.listActiveCategoryIds(campusId),
      doctorRepository.listDoctors(campusId, { activeOnly: true }),
      feeRepository.listFees(campusId),
    ]);
    const doctors = doctorList.map((d) => ({ id: d.id, name: d.fullName }));
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId, ipAddress: ip, entityType: "ip_admissions", entityId: admission.id, eventType: "IP_VISITS_VIEWED", summary: `Visits of ${admission.ipNo} viewed`, newValues: { visits: lines.length } });

    return {
      found: true,
      patient,
      admission: { id: admission.id, ipNo: admission.ipNo, admittedAt: admission.admittedAt, consultantDoctorId: admission.consultantDoctorId },
      visitTypes: procedures.filter((p) => categoryIds.includes(p.categoryId)).map((p) => ({ id: p.id, code: p.code, name: p.name, categoryName: p.categoryName, rate: p.rate, minAmount: p.minAmount, maxAmount: p.maxAmount })),
      doctors,
      fees: feeMap(fees, doctors, categoryId, today),
      days: visitsByDay(lines),
      summary: visitSummary(lines),
      rights: { add: hasPermission(actor, "IP.VISIT.ADD"), discount: hasPermission(actor, "IP.SERVICE.EDIT"), cancel: hasPermission(actor, "IP.VISIT.CANCEL.ADD"), print: hasPermission(actor, "IP.SERVICE.PRINT") },
      today,
    };
  },

  // Every procedure category with whether it is a visit category (a switched-off category of the master shows only while it is still marked).
  async categories(actor) {
    await requirePermission(actor, "IP.VISITCAT.MANAGE");
    const [all, marked] = await Promise.all([procedureRepository.listCategories(actor.activeCampusId), ipVisitRepository.listActiveCategoryIds(actor.activeCampusId)]);
    return all.filter((c) => c.isActive || marked.includes(c.id)).map((c) => ({ id: c.id, code: c.code, name: c.name, groupName: c.groupName, isVisit: marked.includes(c.id) }));
  },

  async setCategory(actor, input) {
    await requirePermission(actor, "IP.VISITCAT.MANAGE");
    const data = visitCategorySchema.parse(input);
    const category = await procedureRepository.getCategory(data.categoryId);
    if (!category || category.campusId !== Number(actor.activeCampusId)) throw errors.validation("Category not found.");
    if (data.isActive && !category.isActive) throw errors.validation(`${category.name} is no longer in use.`);
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      await ipVisitRepository.upsertCategory({ campusId: actor.activeCampusId, categoryId: category.id, isActive: data.isActive, userId: actor.id }, conn);
      await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_visit_categories", entityId: category.id, eventType: "IP_VISIT_CATEGORY_CHANGED", summary: `${category.name} ${data.isActive ? "is now" : "is no longer"} a visit category`, newValues: data }, conn);
      return { ok: true };
    });
  },
};
