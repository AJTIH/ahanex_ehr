import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { AppError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as ipInpatientRepository from "@/features/ip-inpatient/repositories/ipInpatientRepository";
import { inpatientFilterSchema } from "@/features/ip-inpatient/validations/ip-inpatient-validation";
import * as ipAdvanceRepository from "@/features/ip-advance/repositories/ipAdvanceRepository";
import * as ipPartBillRepository from "@/features/ip-part-bill/repositories/ipPartBillRepository";
import { buildPartBill, resolveUpTo } from "@/features/ip-part-bill/rules/part-bill-rules";
import { upToSchema } from "@/features/ip-part-bill/validations/part-bill-validation";

// The part bill of an admitted patient: the charges from admission through a clinic date, by procedure category, with the money received up to then and what is
// still payable. It is worked out on demand and never stored: no number, no table. The service only READS (and writes the audit log); money is taken only at the
// IP advance desk. It is refused once a discharge entry exists.

export const PART_BILL_LIST_PAGE_SIZE = 25;

export const DISCHARGING_MESSAGE = "A discharge entry exists, so a part bill cannot be made. Use discharge billing.";

async function audit(actor, admission, eventType, summary, newValues) {
  const { ip } = await getRequestContext();
  await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_admissions", entityId: admission.admissionId, eventType, summary, newValues });
}

// The figures for an admission: the up-to date resolved against the admission day and today, then the part bill.
async function figures(admission, rawUpTo) {
  const admittedOn = todayInClinic(new Date(admission.admittedAt));
  const today = todayInClinic();
  const upTo = resolveUpTo({ requested: upToSchema.parse({ upTo: rawUpTo }).upTo, today, admittedOn });
  const [sources, entries] = await Promise.all([ipPartBillRepository.listSources(admission.admissionId, upTo), ipPartBillRepository.listEntriesUpTo(admission.admissionId, upTo)]);
  return { upTo, admittedOn, today, partBill: buildPartBill({ sources, entries }) };
}

export const ipPartBillService = {
  // One page of the admitted patients of the campus, to choose whose part bill to open (name / IP no / UHID, ward, consultant). Bad filter values are ignored.
  async admitted(actor, rawFilters = {}) {
    await requirePermission(actor, "IP.PARTBILL.VIEW");
    const filters = inpatientFilterSchema.parse(rawFilters ?? {});
    const campusId = actor.activeCampusId;
    const [{ rows, total }, wards, doctors] = await Promise.all([
      ipInpatientRepository.listInpatients(campusId, filters, { limit: PART_BILL_LIST_PAGE_SIZE, offset: (filters.page - 1) * PART_BILL_LIST_PAGE_SIZE }),
      ipInpatientRepository.listWardRooms(campusId),
      ipInpatientRepository.listDoctorsWithInpatients(campusId),
    ]);
    return { rows, total, page: filters.page, pageSize: PART_BILL_LIST_PAGE_SIZE, filters, wards, doctors };
  },

  // The screen for one patient number (an IP number or a UHID of a patient admitted now). Reading it is audited (no line detail in the audit).
  async forPatient(actor, rawNumber, rawUpTo) {
    await requirePermission(actor, "IP.PARTBILL.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase();
    if (!number) return { found: false };
    const patient = await ipAdvanceRepository.findStandingByNumber(actor.activeCampusId, number);
    if (!patient) return { found: false, number };
    const rights = { print: hasPermission(actor, "IP.PARTBILL.PRINT"), advance: hasPermission(actor, "IP.ADVANCE.ADD") };
    if (await ipAdvanceRepository.hasLiveDischarge(patient.admissionId)) {
      const today = todayInClinic();
      return { found: true, patient, upTo: today, admittedOn: todayInClinic(new Date(patient.admittedAt)), today, partBill: null, blockedBy: DISCHARGING_MESSAGE, rights };
    }
    const data = await figures(patient, rawUpTo);
    await audit(actor, patient, "IP_PART_BILL_VIEWED", `Part bill of ${patient.ipNo} up to ${data.upTo} opened`, { upTo: data.upTo, net: data.partBill.account.netPayable, payable: data.partBill.account.payable });
    return { found: true, patient, ...data, blockedBy: null, rights };
  },

  // The same figures for the print page of an admission. Printing is audited.
  async forPrint(actor, admissionId, rawUpTo) {
    await requirePermission(actor, "IP.PARTBILL.PRINT");
    const id = Number(admissionId);
    const patient = Number.isInteger(id) && id > 0 ? await ipAdvanceRepository.findStandingById(actor.activeCampusId, id) : null;
    if (!patient) throw new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });
    if (await ipAdvanceRepository.hasLiveDischarge(patient.admissionId)) throw new AppError(DISCHARGING_MESSAGE, { code: "IP_PART_BILL_DISCHARGING", status: 409 });
    const data = await figures(patient, rawUpTo);
    await audit(actor, patient, "IP_PART_BILL_PRINTED", `Part bill of ${patient.ipNo} up to ${data.upTo} printed`, { upTo: data.upTo, net: data.partBill.account.netPayable, payable: data.partBill.account.payable });
    return { patient, ...data };
  },
};
