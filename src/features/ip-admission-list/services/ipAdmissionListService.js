import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import * as ipInpatientRepository from "@/features/ip-inpatient/repositories/ipInpatientRepository";
import { inpatientFilterSchema } from "@/features/ip-inpatient/validations/ip-inpatient-validation";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import { TABS } from "@/features/ip-admission-list/constants/admission-list-constants";

// The service desk's Admission list: the patients now admitted and the frame of one patient's page. Read-only; each item on that page
// is read through its own service, which checks its own right.
export const ADMISSION_LIST_PAGE_SIZE = 25;

export const ipAdmissionListService = {
  // One page of the admitted patients of the campus, by name / IP no / UHID, ward (the room of the bed) and consultant. Bad filter values are ignored.
  async list(actor, rawFilters = {}) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const filters = inpatientFilterSchema.parse(rawFilters ?? {});
    const campusId = actor.activeCampusId;
    const [{ rows, total }, wards, doctors] = await Promise.all([
      ipInpatientRepository.listInpatients(campusId, filters, { limit: ADMISSION_LIST_PAGE_SIZE, offset: (filters.page - 1) * ADMISSION_LIST_PAGE_SIZE }),
      ipInpatientRepository.listWardRooms(campusId),
      ipInpatientRepository.listDoctorsWithInpatients(campusId),
    ]);
    return { rows, total, page: filters.page, pageSize: ADMISSION_LIST_PAGE_SIZE, filters, wards, doctors };
  },

  // One patient still admitted in this campus: the patient card and the items the user may open.
  async patient(actor, admissionId) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const id = Number(admissionId);
    const found = Number.isInteger(id) && id > 0 ? await ipInpatientRepository.getInpatient(actor.activeCampusId, id) : null;
    if (!found || found.status !== "ADMITTED") throw errors.notFound("Inpatient not found.");
    const card = await ipServiceRepository.getAdmissionCard(found.admissionId);
    const tabs = TABS.filter((t) => t.rights.every((code) => hasPermission(actor, code))).map((t) => t.key);
    return { admissionId: found.admissionId, ipNo: found.ipNo, consultantName: found.consultantDoctorName, admittedAt: found.admittedAt, card, tabs };
  },
};
