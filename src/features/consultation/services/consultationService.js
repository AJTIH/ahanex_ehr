import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { PAGE_SIZE, pageWindow, parsePage, parsePageSize } from "@/lib/pagination";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import * as visitRepository from "@/features/visit/repositories/visitRepository";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { visitService } from "@/features/visit/services/visitService";
import { HISTORY_LIMIT, PENDING_REQUEST_DAYS } from "@/features/consultation/constants/consultation-constants";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import { clinicMasterService } from "@/features/clinic-master/services/clinicMasterService";
import * as consultationRepository from "@/features/consultation/repositories/consultationRepository";
import * as ipRoomTypeRepository from "@/features/ip-room-type/repositories/ipRoomTypeRepository";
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
  const [diagnoses, prescriptions, procedures, investigations, admission, addenda] = await Promise.all([
    consultationRepository.listDiagnoses(consultation.id),
    consultationRepository.listPrescriptions(consultation.id),
    consultationRepository.listProcedures(consultation.id, "PROCEDURE"),
    consultationRepository.listProcedures(consultation.id, "INVESTIGATION"),
    consultationRepository.getAdmission(consultation.id),
    consultationRepository.listAddenda(consultation.id),
  ]);
  return { ...consultation, diagnoses, prescriptions, procedures, investigations, admission, addenda };
}

// Every requested procedure or investigation must exist and be active in the doctor's campus.
async function checkProcedures(actor, lines, kind = "PROCEDURE") {
  if (lines.length === 0) return;
  const ids = [...new Set(lines.map((l) => l.procedureId))];
  const found = await procedureRepository.getProceduresForBill(actor.activeCampusId, ids);
  const noun = kind === "INVESTIGATION" ? "investigation" : "procedure";
  for (const id of ids) {
    const p = found.find((x) => x.id === id);
    if (!p || !p.isActive) throw errors.validation(`A requested ${noun} was not found or is no longer active.`);
    // The Investigation and Diagnosis card takes any procedure (normal, investigation or diagnostic); only the old Procedure kind stays limited to non-investigations.
    if (kind === "PROCEDURE" && p.groupIsInvestigation) throw errors.validation(`${p.name} is an investigation. Request it in the Investigation and Diagnosis section.`);
  }
}

// What this user may do in the prescription and procedure-request sections of a consultation (the role editor's page-wise rights).
export const sectionRights = (actor) => ({
  prescription: {
    view: hasPermission(actor, "OPD.PRESCRIPTION.VIEW"),
    add: hasPermission(actor, "OPD.PRESCRIPTION.ADD"),
    edit: hasPermission(actor, "OPD.PRESCRIPTION.EDIT"),
    print: hasPermission(actor, "OPD.PRESCRIPTION.PRINT"),
  },
  summary: { view: hasPermission(actor, "OPD.SUMMARY.VIEW"), print: hasPermission(actor, "OPD.SUMMARY.PRINT") },
  procedure: {
    view: hasPermission(actor, "OPD.PROCEDURE.VIEW"),
    add: hasPermission(actor, "OPD.PROCEDURE.ADD"),
    edit: hasPermission(actor, "OPD.PROCEDURE.EDIT"),
  },
  admission: {
    view: hasPermission(actor, "OPD.ADMISSION.VIEW"),
    add: hasPermission(actor, "OPD.ADMISSION.ADD"),
    edit: hasPermission(actor, "OPD.ADMISSION.EDIT"),
  },
  investigation: {
    view: hasPermission(actor, "OPD.INVESTIGATION.VIEW"),
    add: hasPermission(actor, "OPD.INVESTIGATION.ADD"),
    edit: hasPermission(actor, "OPD.INVESTIGATION.EDIT"),
  },
});

// A section the user may not View is left out of what is returned to the screen.
const withoutHiddenSections = (consultation, rights) => ({
  ...consultation,
  prescriptions: rights.prescription.view ? consultation.prescriptions : [],
  procedures: rights.procedure.view ? consultation.procedures : [],
  investigations: rights.investigation.view ? consultation.investigations : [],
  admission: rights.admission.view ? consultation.admission : null,
});

const RX_KEYS = ["itemId", "medicineName", "dose", "frequency", "duration", "quantity", "instructions"];
const ADMISSION_KEYS = ["admissionType", "priority", "departmentId", "bedCategory", "provisionalDiagnosis", "reason", "expectedStayDays", "insuranceType", "remarks"];
const PROC_KEYS = ["procedureId", "schedule", "sessions", "instructions"];
// A medicine from the stock list is the same line whatever its name is now (a rename in the item master is not the doctor's change).
const sameLine = (keys) => (a, b) => keys.every((k) => (k === "medicineName" && a.itemId != null && b.itemId != null) || (a[k] ?? null) === (b[k] ?? null));

// What a save does to a list of lines compared with what is stored: lines appended at the end are an ADD; anything else (a line changed, removed or
// moved) is an EDIT. Both can happen in one save.
export function changeOf(stored, incoming, same) {
  const untouched = stored.every((line, i) => incoming[i] && same(line, incoming[i]));
  return { added: incoming.length > stored.length, edited: !untouched };
}

async function saveContent(actor, conn, consultation, data) {
  const rights = sectionRights(actor);
  await checkProcedures(actor, data.procedures, "PROCEDURE");
  await checkProcedures(actor, data.investigations, "INVESTIGATION");
  const prescriptions = await resolvePrescriptions(actor, data.prescriptions);
  await consultationRepository.updateFields(consultation.id, data, actor.id, conn);
  await consultationRepository.replaceDiagnoses(consultation.id, data.diagnoses, conn);

  // A section the user cannot see is not touched: what is stored stays.
  let rxLines = await consultationRepository.listPrescriptions(consultation.id, conn);
  if (rights.prescription.view) {
    const change = changeOf(rxLines, prescriptions, sameLine(RX_KEYS));
    if (change.added) await requirePermission(actor, "OPD.PRESCRIPTION.ADD");
    if (change.edited) await requirePermission(actor, "OPD.PRESCRIPTION.EDIT");
    await consultationRepository.replacePrescriptions(consultation.id, prescriptions, conn);
    rxLines = prescriptions;
  }
  for (const [kind, section, key, lines] of [
    ["PROCEDURE", "PROCEDURE", "procedure", data.procedures],
    ["INVESTIGATION", "INVESTIGATION", "investigation", data.investigations],
  ]) {
    if (!rights[key].view) continue;
    const stored = await consultationRepository.listProcedures(consultation.id, kind, conn);
    const change = changeOf(stored, lines, sameLine(PROC_KEYS));
    if (change.added) await requirePermission(actor, `OPD.${section}.ADD`);
    if (change.edited) await requirePermission(actor, `OPD.${section}.EDIT`);
    await consultationRepository.replaceProcedures(consultation.id, kind, lines, conn);
  }
  if (rights.admission.view) {
    const stored = await consultationRepository.getAdmission(consultation.id, conn);
    const incoming = data.admission;
    if (incoming?.departmentId) {
      const departments = await consultationRepository.listAdmittingDepartments(actor.activeCampusId, conn);
      if (!departments.some((d) => d.id === incoming.departmentId)) throw errors.validation("Choose an active department of this campus for the admission.");
    }
    // The room type asked for must be an active one of this campus (a request that already has it keeps it, even if the type has been switched off since).
    if (incoming && incoming.bedCategory !== stored?.bedCategory) {
      const types = await ipRoomTypeRepository.listActive(actor.activeCampusId, conn);
      if (!types.some((t) => t.code === incoming.bedCategory)) throw errors.validation("Choose an active room type for the admission.");
    }
    const change = changeOf(stored ? [stored] : [], incoming ? [incoming] : [], sameLine(ADMISSION_KEYS));
    if (change.added) await requirePermission(actor, "OPD.ADMISSION.ADD");
    if (change.edited) await requirePermission(actor, "OPD.ADMISSION.EDIT");
    await consultationRepository.replaceAdmission(consultation, incoming, actor.id, conn);
  }
  return rxLines;
}

// A follow-up cannot be before the visit.
async function checkFollowUp(consultation, data, conn) {
  if (data.followUpDate === null) return;
  const visit = await visitRepository.getVisit(consultation.visitId, conn);
  if (visit && data.followUpDate < visit.visitDate) throw errors.validation("The follow-up date cannot be before the visit.");
}

export const consultationService = {
  // The day's list: only the visits booked with the doctor this login is linked to (`ownDoctorId`); a login with no doctor sees an empty list.
  // One page at a time: `input.size` (rows that fit the window, 5..100) and `input.page` come from the page's ?query.
  async queue(actor, input = {}) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    const doctorId = await myDoctorId(actor);
    const today = todayInClinic();
    const asked = String(input.date ?? "");
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(asked) && new Date(`${asked}T00:00:00Z`).toISOString().slice(0, 10) === asked;
    const date = valid ? asked : today;
    const pageSize = input.size ? parsePageSize(input.size) : PAGE_SIZE;
    const { limit, offset } = pageWindow(input.page, pageSize);
    // Only the logged-in doctor's own patients; a login not linked to a doctor sees none.
    const [visits, counts] = doctorId
      ? await Promise.all([
          consultationRepository.listQueue(actor.activeCampusId, date, doctorId, { limit, offset }),
          consultationRepository.countQueueByStatus(actor.activeCampusId, date, doctorId),
        ])
      : [[], { WAITING: 0, IN_PROGRESS: 0, COMPLETED: 0 }];
    const total = counts.WAITING + counts.IN_PROGRESS + counts.COMPLETED;
    return { date, today, ownDoctorId: doctorId, canWork: Boolean(doctorId) && hasPermission(actor, "OPD.CONSULT.ADD"), visits, counts, total, page: parsePage(input.page), pageSize, sized: Boolean(input.size) };
  },

  // The medicines a doctor can pick from (the item master, active items only).
  async prescribableItems(actor) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const items = await masterRepository.listItems(actor.activeCampusId, { activeOnly: true });
    return items.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit }));
  },

  // The dosages and frequencies a doctor can pick from (the Clinic masters, active rows only), and whether this user may add a missing one.
  async prescriptionMasters(actor) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const [dosages, frequencies] = await Promise.all([clinicMasterRepository.listRows(CLINIC_MASTERS.dosages, actor.activeCampusId), clinicMasterRepository.listRows(CLINIC_MASTERS.frequencies, actor.activeCampusId)]);
    const pick = (rows) => rows.filter((r) => Number(r.is_active) === 1).map((r) => ({ id: Number(r.id), name: r.name, qtyPerDay: r.amount == null ? null : Number(r.amount) }));
    return {
      dosages: pick(dosages),
      frequencies: pick(frequencies),
      canAddDosage: hasPermission(actor, "CLINIC.DOSAGE.ADD"),
      canAddFrequency: hasPermission(actor, "CLINIC.FREQUENCY.ADD"),
    };
  },

  // Adds a missing dosage or frequency from the consultation screen. The Clinic master service does the work (its own add right, validation,
  // duplicate check and audit); the code is made from the name.
  async addPrescriptionMaster(actor, kind, name, qtyPerDay = null) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    if (kind !== "dosages" && kind !== "frequencies") throw errors.validation("Choose dosage or frequency.");
    const text = String(name ?? "").trim();
    if (!text) throw errors.validation("Enter a name.");
    const base = text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
    const code = base.length >= 2 ? base : `${base}X`.padEnd(2, "X");
    const created = await clinicMasterService.create(actor, kind, { code, name: text, flag: false, amount: kind === "frequencies" ? qtyPerDay : null });
    const saved = kind === "frequencies" ? await clinicMasterRepository.getRow(CLINIC_MASTERS.frequencies, created.id) : null;
    return { id: created.id, name: text, qtyPerDay: saved?.amount == null ? null : Number(saved.amount) };
  },

  // Procedure requests still to be billed, for the procedure billing desk (needs the billing right). Last PENDING_REQUEST_DAYS days.
  async pendingProcedureRequests(actor) {
    await requirePermission(actor, "BILL.ADD");
    await requirePermission(actor, "BILL.PENDING.VIEW");
    const since = new Date(`${todayInClinic()}T00:00:00Z`);
    since.setUTCDate(since.getUTCDate() - PENDING_REQUEST_DAYS);
    return consultationRepository.listPendingProcedureRequests(actor.activeCampusId, since.toISOString().slice(0, 10));
  },

  // Called by the billing service inside its transaction: marks the requests billed on the bill line just made. Refuses a request that is not
  // this patient's, not for this procedure, or already billed.
  // The requests billed on a bill (the billing service checked the right); lets an edited bill take them again.
  async requestsBilledOnBill(actor, billId) {
    return consultationRepository.listRequestsBilledOnBill(actor.activeCampusId, billId);
  },

  async claimProcedureRequests(actor, conn, { patientId, procedureId, requestIds, billLineId }) {
    for (const requestId of requestIds) {
      const ok = await consultationRepository.claimProcedureRequest({ campusId: actor.activeCampusId, patientId, requestId, procedureId, billLineId }, conn);
      if (!ok) throw errors.conflict("A procedure request on the bill is no longer pending. Refresh the billing screen.");
    }
  },

  // ---- for the IP admission desk (the IP admission service calls these; the request table belongs here) ----

  // The admission requests waiting for the IP admission desk (completed consultations only).
  async pendingAdmissionRequests(actor) {
    await requirePermission(actor, "IP.REQUEST.VIEW");
    return consultationRepository.listPendingAdmissionRequests(actor.activeCampusId);
  },

  // One request of this campus, to prefill an admission (any status, so the desk sees what became of it).
  async admissionRequest(actor, requestId) {
    await requirePermission(actor, "IP.ADMISSION.ADD");
    const request = await consultationRepository.getAdmissionRequestById(requestId);
    if (!request || request.campusId !== Number(actor.activeCampusId)) throw errors.validation("That admission request was not found.");
    return request;
  },

  // Inside the IP service's transaction: the request is admitted or declined. Refuses a request that is not waiting any more.
  async closeAdmissionRequest(actor, conn, requestId, { status, declineReason = null }) {
    const request = await consultationRepository.getAdmissionRequestById(requestId, conn);
    if (!request || request.campusId !== Number(actor.activeCampusId)) throw errors.validation("That admission request was not found.");
    if (request.consultationStatus !== "COMPLETED") throw errors.validation("The consultation of this request is not completed yet.");
    if (!(await consultationRepository.closeAdmissionRequest(requestId, { status, userId: actor.id, declineReason }, conn))) {
      throw errors.conflict("This admission request was just handled by someone else.");
    }
    return request;
  },

  // The speciality (clinical) departments of the campus with their speciality ids, for the IP admission desk (its own right instead of the doctor's).
  async admissionDepartmentsFor(actor) {
    await requirePermission(actor, "IP.ADMISSION.ADD");
    return consultationRepository.listSpecialityDepartments(actor.activeCampusId);
  },

  // The departments a doctor can name as the admitting department of an admission request.
  async admissionDepartments(actor) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    return consultationRepository.listAdmittingDepartments(actor.activeCampusId);
  },

  // The room types a doctor can ask for in an admission request: [{ value: code, label: name }].
  async admissionRoomTypes(actor) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    return (await ipRoomTypeRepository.listActive(actor.activeCampusId)).map((t) => ({ value: t.code, label: t.name }));
  },

  // The procedures a doctor can request (active ones) and this doctor's favourites (the heart). `canFavorite`: the login is linked to a doctor.
  async procedureChoices(actor) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const doctorId = await myDoctorId(actor);
    const [list, favoriteIds] = await Promise.all([procedureRepository.listProcedures(actor.activeCampusId, { activeOnly: true }), doctorId ? consultationRepository.listFavoriteProcedureIds(doctorId) : []]);
    return {
      procedures: list.map((p) => ({ id: p.id, code: p.code, name: p.name, groupName: p.groupName, groupType: p.groupType, isInvestigation: p.groupIsInvestigation })),
      favoriteIds,
      canFavorite: Boolean(doctorId),
    };
  },

  // Marks or unmarks a procedure as this doctor's favourite. Only the doctor's own list; audited.
  async setFavoriteProcedure(actor, procedureId, favorite) {
    await requirePermission(actor, "OPD.CONSULT.ADD");
    const doctorId = await myDoctorId(actor);
    if (!doctorId) throw errors.forbidden("Your login is not linked to a doctor, so you have no favourites.");
    const id = Number(procedureId);
    const found = Number.isInteger(id) && id > 0 ? await procedureRepository.getProceduresForBill(actor.activeCampusId, [id]) : [];
    if (found.length === 0 || (favorite && !found[0].isActive)) throw errors.validation("That procedure was not found or is no longer active.");
    return withTransaction(async (conn) => {
      const changed = favorite
        ? await consultationRepository.addFavoriteProcedure(actor.activeCampusId, doctorId, id, conn)
        : await consultationRepository.removeFavoriteProcedure(doctorId, id, conn);
      if (changed) await audit(actor, conn, { eventType: favorite ? "FAVORITE_PROCEDURE_ADDED" : "FAVORITE_PROCEDURE_REMOVED", entityType: "doctor_favorite_procedures", entityId: id, summary: `Favourite procedure ${favorite ? "marked" : "unmarked"}: ${found[0].code}` });
      return { procedureId: id, favorite: Boolean(favorite) };
    });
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
      consultation: consultation ? withoutHiddenSections(await assemble(consultation), sectionRights(actor)) : null,
      rights: sectionRights(actor),
      startBlockedReason,
      canStart,
      canEdit: canWork && consultation?.status === "IN_PROGRESS",
      canAddendum: Boolean(consultation) && consultation.status === "COMPLETED" && hasPermission(actor, "OPD.ADDENDUM.ADD"),
    };
  },

  // What the printed prescription shows: the patient, the doctor, the diagnoses, the medicines, the procedures requested, the advice and the follow-up. Only after the
  // consultation is completed (a draft is never handed to a patient). Reading it is audited.
  // `counter`: asked by the billing or pharmacy counter (their own right instead of the consultation View right); that copy leaves the diagnoses out.
  async prescriptionDocument(actor, visitId, { counter = false } = {}) {
    if (counter) {
      if (!hasPermission(actor, "BILL.PRINT") && !hasPermission(actor, "PHARM.PRINT")) throw errors.forbidden();
    } else {
      await requirePermission(actor, "OPD.CONSULT.VIEW");
      await requirePermission(actor, "OPD.PRESCRIPTION.PRINT");
    }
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
      summary: `Prescription of visit ${visit.visitNo} opened for printing${counter ? " at a counter" : ""}`,
    });
    return { visit, doctor, patient, diagnoses: counter ? [] : full.diagnoses, prescriptions: full.prescriptions, procedures: full.procedures, investigations: full.investigations, advice: full.advice, followUpDate: full.followUpDate, completedAt: full.completedAt };
  },

  // The OP treatment summary of a visit: the whole visit on one page for the record and for the patient: the nursing assessment, the doctor's findings,
  // diagnosis, medicines (with what the pharmacy dispensed), procedures (with what was billed), advice, follow-up, addenda and the visit charges.
  // Only for a completed consultation. Sections the user has no right to (assessment, prescription, procedures, fees) are left out. Audited.
  async opSummary(actor, visitId) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    await requirePermission(actor, "OPD.SUMMARY.VIEW");
    const visit = await loadVisit(actor, visitId);
    const consultation = await consultationRepository.getByVisit(visit.id);
    if (!consultation) throw errors.validation("No consultation has been recorded for this visit.");
    if (consultation.status !== "COMPLETED") throw errors.validation("The summary is available after the consultation is completed.");
    const rights = sectionRights(actor);
    const [full, doctor, patient, dispensed, billNos, investigationBillNos] = await Promise.all([
      assemble(consultation),
      doctorRepository.getDoctor(visit.doctorId),
      patientRepository.getPatientById(visit.patientId),
      rights.prescription.view ? consultationRepository.listDispensedByLine(consultation.id) : [],
      rights.procedure.view ? consultationRepository.listBillNoByProcedureLine(consultation.id, "PROCEDURE") : [],
      rights.investigation.view ? consultationRepository.listBillNoByProcedureLine(consultation.id, "INVESTIGATION") : [],
    ]);
    let assessment = null;
    if (hasPermission(actor, "OPD.ASSESS.VIEW")) {
      try {
        assessment = await assessmentService.summaryForVisit(actor, visit.id);
      } catch (error) {
        if (error?.code !== "FORBIDDEN") throw error;
      }
    }
    // The visit charges (the visit service checks the visit View right); left out when the user has none.
    let charges = null;
    try {
      const v = await visitService.get(actor, visit.id);
      charges = { registrationFee: v.registrationFee, consultationFee: v.consultationFee, totalAmount: v.totalAmount, heldAmount: v.heldAmount, balance: v.balance, cancelled: v.status === "CANCELLED" };
    } catch (error) {
      if (error?.code !== "FORBIDDEN") throw error;
    }
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "OP_SUMMARY_VIEWED",
      entityType: "consultations",
      entityId: consultation.id,
      summary: `OP treatment summary of visit ${visit.visitNo} opened`,
    });
    const shown = withoutHiddenSections(full, rights);
    return {
      visit,
      doctor,
      patient,
      assessment,
      charges,
      canPrint: hasPermission(actor, "OPD.SUMMARY.PRINT"),
      consultation: {
        ...shown,
        prescriptions: shown.prescriptions.map((p, i) => ({ ...p, dispensed: dispensed[i] ?? 0 })),
        procedures: shown.procedures.map((p, i) => ({ ...p, billNo: billNos[i] ?? null })),
        investigations: shown.investigations.map((p, i) => ({ ...p, billNo: investigationBillNos[i] ?? null })),
      },
    };
  },

  // The patient's earlier completed consultations, for the doctor reading the history while seeing the patient.
  async history(actor, patientId, { excludeVisitId = 0 } = {}) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    return consultationRepository.listHistory(patientId, { excludeVisitId, limit: HISTORY_LIMIT });
  },

  // One earlier consultation of the patient in full (the consultation, the nursing initial assessment of that visit and the patient), for the
  // A4 window opened from the history card. Completed consultations only. Reading it is audited.
  async historyEntry(actor, visitId) {
    await requirePermission(actor, "OPD.CONSULT.VIEW");
    const visit = await loadVisit(actor, visitId);
    const consultation = await consultationRepository.getByVisit(visit.id);
    if (!consultation || consultation.status !== "COMPLETED") throw errors.validation("That consultation is not completed.");
    const [full, patientRow] = await Promise.all([assemble(consultation), patientRepository.getPatientById(visit.patientId)]);
    // The nursing assessment of that visit (left out without the assessment View right).
    let assessment = null;
    if (hasPermission(actor, "OPD.ASSESS.VIEW")) {
      try {
        assessment = await assessmentService.summaryForVisit(actor, visit.id);
      } catch (error) {
        if (error?.code !== "FORBIDDEN") throw error;
      }
    }
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "CONSULTATION_HISTORY_VIEWED",
      entityType: "consultations",
      entityId: consultation.id,
      summary: `Earlier consultation of visit ${visit.visitNo} opened from the history`,
    });
    const patient = patientRow ? { fullName: patientRow.fullName, uhid: patientRow.uhid, dateOfBirth: patientRow.dateOfBirth ?? null, dobIsEstimated: Boolean(patientRow.dobIsEstimated), gender: patientRow.gender ?? null } : null;
    return { patient, entry: { visitId: visit.id, visitNo: visit.visitNo, visitDate: visit.visitDate, doctorName: visit.doctorName, consultation: withoutHiddenSections(full, sectionRights(actor)), assessment, hidden: { prescription: !sectionRights(actor).prescription.view, procedure: !sectionRights(actor).procedure.view, investigation: !sectionRights(actor).investigation.view, admission: !sectionRights(actor).admission.view } } };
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
        newValues: { changed: changedFields(consultation, data), diagnosisCount: data.diagnoses.length, prescriptionCount: prescriptions.length, procedureCount: data.procedures.length, investigationCount: data.investigations.length, admissionRequested: data.admission !== null },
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
