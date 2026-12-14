import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import { consultationService } from "@/features/consultation/services/consultationService";
import * as ipAdmissionRepository from "@/features/ip-admission/repositories/ipAdmissionRepository";
import { DOCUMENT_KINDS } from "@/features/ip-admission/constants/ip-admission-constants";
import { createAdmissionSchema, documentSchema, reasonSchema, updateAdmissionSchema } from "@/features/ip-admission/validations/ip-admission-validation";

// The one owner of IP admissions and their documents checklist. An admission is made for a registered patient (with or without the doctor's request
// from the consultation), gets its own IP number from the IP_ADMISSION series, and stands until it is cancelled (discharge comes with its own part).
// Order inside every write: permission -> validate -> business rules -> one transaction (number + rows + request + audit). Nothing is deleted.

const SERIES = "IP_ADMISSION";
const notFound = () => new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_admissions", ...entry }, conn);
}

// "2026-12-05" + "14:30" on the clinic's clock (Asia/Kolkata) -> the UTC instant, as a Date and as the DATETIME(3) text.
function clinicInstant(date, time) {
  const instant = new Date(`${date}T${time}:00+05:30`);
  return Number.isNaN(instant.getTime()) ? null : instant;
}
const toDatetime = (instant) => instant.toISOString().replace("T", " ").slice(0, 23);

// An admission of another campus does not exist for this user.
async function load(actor, id, conn) {
  const admission = conn ? await ipAdmissionRepository.lockAdmission(id, conn) : await ipAdmissionRepository.getAdmission(id);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw notFound();
  return admission;
}

// The doctors, department and relationship an admission names must be active rows of this campus.
async function checkReferences(actor, data) {
  const [departments, doctors, relationships] = await Promise.all([
    "departmentId" in data ? consultationDepartments(actor) : [],
    doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }),
    clinicMasterRepository.listRows(CLINIC_MASTERS.relationships, actor.activeCampusId),
  ]);
  if ("departmentId" in data && !departments.some((d) => d.id === data.departmentId)) throw errors.validation("Choose an active department of this campus.");
  if ("admittingDoctorId" in data) {
    const admitting = doctors.find((d) => d.id === data.admittingDoctorId);
    if (!admitting) throw errors.validation("Choose an active admitting doctor of this campus.");
    const department = departments.find((d) => d.id === data.departmentId);
    if (department?.specialityIds && !department.specialityIds.includes(admitting.specialityId)) throw errors.validation("The admitting doctor does not belong to the admitting department.");
  }
  if (!doctors.some((d) => d.id === data.consultantDoctorId)) throw errors.validation("Choose an active consultant doctor of this campus.");
  if (data.bystanderRelationshipId != null && !relationships.some((r) => Number(r.id) === data.bystanderRelationshipId && Number(r.is_active) === 1)) throw errors.validation("Choose a relationship from the list.");
}

const consultationDepartments = (actor) => consultationService.admissionDepartmentsFor(actor);

export const ipAdmissionService = {
  // The IP home: what is waiting and what stands. Each number needs its own right.
  async overview(actor) {
    const [pending, counts] = await Promise.all([
      hasPermission(actor, "IP.REQUEST.VIEW") ? consultationService.pendingAdmissionRequests(actor) : null,
      hasPermission(actor, "IP.ADMISSION.VIEW") ? ipAdmissionRepository.counts(actor.activeCampusId, toDatetime(clinicInstant(todayInClinic(), "00:00"))) : null,
    ]);
    return { pendingRequests: pending ? pending.length : null, standing: counts?.standing ?? null, admittedToday: counts?.today ?? null };
  },

  // The doctors' admission requests waiting for the desk. Reading them is audited (diagnosis and reason).
  async requests(actor) {
    await requirePermission(actor, "IP.REQUEST.VIEW");
    const list = await consultationService.pendingAdmissionRequests(actor);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType: "ADMISSION_REQUESTS_VIEWED", entityType: "consultation_admission_requests", summary: "Admission requests listed" });
    return list;
  },

  // The requests of one patient still waiting for the desk (normally none or one), in full, so the desk can load one into the admission form.
  async requestsForPatient(actor, patientId) {
    await requirePermission(actor, "IP.REQUEST.VIEW");
    await requirePermission(actor, "IP.ADMISSION.ADD");
    const waiting = (await consultationService.pendingAdmissionRequests(actor)).filter((r) => r.patientId === Number(patientId));
    return Promise.all(waiting.map((r) => consultationService.admissionRequest(actor, r.id)));
  },

  // Declines a request with a reason (the request leaves the list; the doctor's consultation is not changed).
  async declineRequest(actor, requestId, input) {
    await requirePermission(actor, "IP.REQUEST.EDIT");
    const data = reasonSchema.parse(input);
    return withTransaction(async (conn) => {
      const request = await consultationService.closeAdmissionRequest(actor, conn, requestId, { status: "DECLINED", declineReason: data.reason });
      await audit(actor, conn, { eventType: "ADMISSION_REQUEST_DECLINED", entityType: "consultation_admission_requests", entityId: request.id, summary: `Admission request of ${request.uhid} declined`, newValues: { requestId: request.id, reason: data.reason } });
      return { id: request.id };
    });
  },

  // What the admission form needs: the departments, the active doctors and the relationships; and, for an admission from a request, the request.
  async formOptions(actor, { requestId = null } = {}) {
    await requirePermission(actor, "IP.ADMISSION.ADD");
    const [departments, doctors, relationships, request] = await Promise.all([
      consultationDepartments(actor),
      doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }),
      clinicMasterRepository.listRows(CLINIC_MASTERS.relationships, actor.activeCampusId),
      requestId ? consultationService.admissionRequest(actor, requestId) : null,
    ]);
    return {
      departments,
      doctors: doctors.map((d) => ({ id: d.id, name: d.fullName, speciality: d.speciality, specialityId: d.specialityId })),
      relationships: relationships.filter((r) => Number(r.is_active) === 1).map((r) => ({ id: Number(r.id), name: r.name })),
      beds: hasPermission(actor, "IP.BEDALLOC.ADD") ? await ipBedService.bedsForPicker(actor) : [],
      request,
      today: todayInClinic(),
    };
  },

  // What the edit form needs: the active doctors and the relationships.
  async editOptions(actor) {
    await requirePermission(actor, "IP.ADMISSION.EDIT");
    const [doctors, relationships] = await Promise.all([doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }), clinicMasterRepository.listRows(CLINIC_MASTERS.relationships, actor.activeCampusId)]);
    return {
      departments: [],
      doctors: doctors.map((d) => ({ id: d.id, name: d.fullName, speciality: d.speciality })),
      relationships: relationships.filter((r) => Number(r.is_active) === 1).map((r) => ({ id: Number(r.id), name: r.name })),
      request: null,
      today: todayInClinic(),
    };
  },

  async admit(actor, input) {
    await requirePermission(actor, "IP.ADMISSION.ADD");
    const data = createAdmissionSchema.parse(input);
    const admittedAt = clinicInstant(data.admittedDate, data.admittedTime);
    if (!admittedAt) throw errors.validation("Enter a valid admission date and time.");
    if (admittedAt.getTime() > Date.now() + 5 * 60 * 1000) throw errors.validation("The admission time cannot be in the future.");
    if (data.expectedDischargeDate && data.expectedDischargeDate < data.admittedDate) throw errors.validation("The expected discharge date cannot be before the admission.");

    const patient = await patientRepository.getPatientById(data.patientId);
    if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
    if (!patient.isActive) throw errors.validation("This patient is inactive. Reactivate the patient first.");
    await checkReferences(actor, data);

    try {
      return await withTransaction(async (conn) => {
        const standing = await ipAdmissionRepository.findStandingAdmission(patient.id, conn);
        if (standing) throw errors.conflict(`${patient.fullName} is already admitted (${standing.ipNo}). Cancel that admission or discharge the patient first.`);
        let visitId = null;
        if (data.requestId !== null) {
          const request = await consultationService.closeAdmissionRequest(actor, conn, data.requestId, { status: "ADMITTED" });
          if (request.patientId !== patient.id) throw errors.validation("That admission request is for another patient.");
          visitId = request.visitId;
        }
        const { formatted: ipNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES });
        const id = await ipAdmissionRepository.insertAdmission(
          { ...data, campusId: actor.activeCampusId, ipNo, patientId: patient.id, requestId: data.requestId, visitId, admittedAt: toDatetime(admittedAt), createdBy: actor.id },
          conn,
        );
        await ipAdmissionRepository.insertDocumentRows(id, DOCUMENT_KINDS.map((k) => k.value), conn);
        // A bed given at the same time (the bed service checks the allocation right and that the bed is free, in this transaction).
        await ipBedService.allocateInTransaction(actor, conn, { admissionId: id, bedId: data.bedId });
        await audit(actor, conn, {
          eventType: "ADMISSION_CREATED",
          entityId: id,
          summary: `Admission ${ipNo} created`,
          newValues: { ipNo, bedId: data.bedId, patientId: patient.id, requestId: data.requestId, admissionType: data.admissionType, admissionSource: data.admissionSource, departmentId: data.departmentId, admittingDoctorId: data.admittingDoctorId, consultantDoctorId: data.consultantDoctorId, insuranceType: data.insuranceType },
        });
        return { id, ipNo };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This admission could not be saved because the number or the request is already used. Try again.");
      throw error;
    }
  },

  // The list (newest first): `status` ADMITTED / CANCELLED or none for all, `q` the IP number, UHID or name.
  async list(actor, { status = null, q = null } = {}) {
    await requirePermission(actor, "IP.ADMISSION.VIEW");
    const wanted = ["ADMITTED", "CANCELLED", "DISCHARGED"].includes(status) ? status : null;
    return ipAdmissionRepository.listAdmissions(actor.activeCampusId, { status: wanted, q: q ? String(q).trim().slice(0, 60) || null : null });
  },

  // One admission with its documents checklist. Reading it is audited.
  async get(actor, id) {
    await requirePermission(actor, "IP.ADMISSION.VIEW");
    const admission = await load(actor, id);
    const documents = await ipAdmissionRepository.listDocuments(admission.id);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType: "ADMISSION_VIEWED", entityType: "ip_admissions", entityId: admission.id, summary: `Admission ${admission.ipNo} opened` });
    return { ...admission, documents, bed: await ipBedService.forAdmission(admission.id) };
  },

  // For the clinical chart (its service has already checked the chart right): the admission of this campus with the patient, or null.
  async admissionForChart(actor, id) {
    const admission = await ipAdmissionRepository.getAdmission(id);
    return admission && admission.campusId === Number(actor.activeCampusId) ? admission : null;
  },

  // For the discharge (its service has already checked the discharge right): the admission of this campus with the patient, locked when a connection is given.
  async admissionForDischarge(actor, id, conn) {
    const admission = conn ? await ipAdmissionRepository.lockAdmission(Number(id), conn) : await ipAdmissionRepository.getAdmission(Number(id));
    if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });
    return admission;
  },

  // Called by the discharge service inside the completion: the admission no longer stands.
  async markDischarged(actor, conn, id, { type, at = null }) {
    const admission = await load(actor, id, conn);
    if (admission.status !== "ADMITTED") throw errors.validation("This admission does not stand any more.");
    if (!(await ipAdmissionRepository.markDischarged(admission.id, { userId: actor.id, type, at }, conn))) throw errors.conflict("This admission was just changed by someone else.");
    await audit(actor, conn, { eventType: "ADMISSION_DISCHARGED", entityId: admission.id, summary: `Admission ${admission.ipNo} discharged`, newValues: { type } });
  },

  // Called by the discharge entry service when an entry made by mistake is reversed (no discharge bill yet): the admission stands again.
  async reopenDischarged(actor, conn, id) {
    const admission = await load(actor, id, conn);
    if (admission.status !== "DISCHARGED") throw errors.validation("This admission is not discharged.");
    if (!(await ipAdmissionRepository.reopenDischarged(admission.id, { userId: actor.id }, conn))) throw errors.conflict("This admission was just changed by someone else.");
    await audit(actor, conn, { eventType: "ADMISSION_DISCHARGE_REVERSED", entityId: admission.id, summary: `Discharge of ${admission.ipNo} reversed` });
  },

  // The admission form for printing. Needs the Print right as well as View.
  async printDocument(actor, id) {
    await requirePermission(actor, "IP.ADMISSION.PRINT");
    return this.get(actor, id);
  },

  // Changes what can change after admission (consultant, referring doctor, diagnosis, reason, bystander, payment, expected discharge). Only while it stands.
  async update(actor, id, input) {
    await requirePermission(actor, "IP.ADMISSION.EDIT");
    const data = updateAdmissionSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await load(actor, id, conn);
      if (admission.status !== "ADMITTED") throw errors.validation("A cancelled admission cannot be changed.");
      if (data.expectedDischargeDate && data.expectedDischargeDate < admission.admittedAt.slice(0, 10)) throw errors.validation("The expected discharge date cannot be before the admission.");
      await checkReferences(actor, data);
      const before = { consultantDoctorId: admission.consultantDoctorId, referringDoctorName: admission.referringDoctorName, provisionalDiagnosis: admission.provisionalDiagnosis, admissionReason: admission.admissionReason, bystanderName: admission.bystanderName, bystanderRelationshipId: admission.bystanderRelationshipId, bystanderMobile: admission.bystanderMobile, bystanderAddress: admission.bystanderAddress, insuranceType: admission.insuranceType, expectedDischargeDate: admission.expectedDischargeDate };
      const changed = Object.keys(before).filter((k) => (before[k] ?? null) !== (data[k] ?? null));
      if (changed.length === 0) return { id: admission.id, changed };
      await ipAdmissionRepository.updateAdmission(admission.id, { ...data, updatedBy: actor.id }, conn);
      // The audit row names the fields that changed, never the clinical text or the bystander's details.
      await audit(actor, conn, { eventType: "ADMISSION_UPDATED", entityId: admission.id, summary: `Admission ${admission.ipNo} updated`, newValues: { changed } });
      return { id: admission.id, changed };
    });
  },

  // Ticks (received) or unticks one document of the checklist.
  async setDocument(actor, id, input) {
    await requirePermission(actor, "IP.ADMISSION.EDIT");
    const data = documentSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await load(actor, id, conn);
      if (admission.status !== "ADMITTED") throw errors.validation("The documents of a cancelled admission cannot be changed.");
      if (!(await ipAdmissionRepository.setDocument(admission.id, { kind: data.kind, received: data.received, remarks: data.remarks, userId: actor.id }, conn))) throw errors.validation("That document is not on this admission.");
      await audit(actor, conn, { eventType: "ADMISSION_DOCUMENT_SET", entityId: admission.id, summary: `Admission ${admission.ipNo}: ${data.kind} ${data.received ? "received" : "not received"}`, newValues: { kind: data.kind, received: data.received } });
      return { id: admission.id };
    });
  },

  // Cancels an admission made by mistake: it stays on the record with who, when and why. Its request (if any) stays handled.
  async cancel(actor, id, input) {
    await requirePermission(actor, "IP.ADMISSION.CANCEL.ADD");
    const data = reasonSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await load(actor, id, conn);
      if (admission.status !== "ADMITTED") throw errors.validation("This admission is already cancelled.");
      if (!(await ipAdmissionRepository.markCancelled(admission.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.conflict("This admission was just cancelled by someone else.");
      await ipBedService.releaseForCancelledAdmission(actor, conn, admission.id); // the bed it lay in is free again
      await audit(actor, conn, { eventType: "ADMISSION_CANCELLED", entityId: admission.id, summary: `Admission ${admission.ipNo} cancelled`, newValues: { reason: data.reason } });
      return { id: admission.id };
    });
  },
};
