import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-room-type/repositories/ipRoomTypeRepository", () => ({ listActive: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn(), getDoctor: vi.fn() }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ listProcedures: vi.fn(), getProceduresForBill: vi.fn() }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ listRows: vi.fn(), getRow: vi.fn() }));
vi.mock("@/features/clinic-master/services/clinicMasterService", () => ({ clinicMasterService: { create: vi.fn() } }));
vi.mock("@/features/assessment/services/assessmentService", () => ({ assessmentService: { summaryForVisit: vi.fn() } }));
vi.mock("@/features/visit/repositories/visitRepository", () => ({ getVisit: vi.fn() }));
vi.mock("@/features/visit/services/visitService", () => ({ visitService: { markCompleted: vi.fn(), get: vi.fn() } }));
vi.mock("@/features/consultation/repositories/consultationRepository", () => ({
  getByVisit: vi.fn(),
  getByIdForUpdate: vi.fn(),
  insertConsultation: vi.fn(),
  updateFields: vi.fn(),
  markCompleted: vi.fn(),
  replaceDiagnoses: vi.fn(),
  replacePrescriptions: vi.fn(),
  replaceProcedures: vi.fn(),
  getAdmission: vi.fn(),
  replaceAdmission: vi.fn(),
  listAdmittingDepartments: vi.fn(),
  listProcedures: vi.fn(),
  listDispensedByLine: vi.fn(),
  listBillNoByProcedureLine: vi.fn(),
  listFavoriteProcedureIds: vi.fn(),
  addFavoriteProcedure: vi.fn(),
  removeFavoriteProcedure: vi.fn(),
  listDiagnoses: vi.fn(),
  listPrescriptions: vi.fn(),
  listAddenda: vi.fn(),
  insertAddendum: vi.fn(),
  listQueue: vi.fn(),
  countQueueByStatus: vi.fn(),
  listHistory: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const patients = await import("@/features/patient/repositories/patientRepository");
const items = await import("@/features/inventory/repositories/masterRepository");
const visits = await import("@/features/visit/repositories/visitRepository");
const { visitService } = await import("@/features/visit/services/visitService");
const repo = await import("@/features/consultation/repositories/consultationRepository");
const roomTypes = await import("@/features/ip-room-type/repositories/ipRoomTypeRepository");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const { auditService } = await import("@/services/auditService");
const { consultationService } = await import("@/features/consultation/services/consultationService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");

const today = todayInClinic();
const SECTION_RIGHTS = ["OPD.PRESCRIPTION.VIEW", "OPD.PRESCRIPTION.ADD", "OPD.PRESCRIPTION.EDIT", "OPD.PROCEDURE.VIEW", "OPD.PROCEDURE.ADD", "OPD.PROCEDURE.EDIT", "OPD.INVESTIGATION.VIEW", "OPD.INVESTIGATION.ADD", "OPD.INVESTIGATION.EDIT", "OPD.ADMISSION.VIEW", "OPD.ADMISSION.ADD", "OPD.ADMISSION.EDIT"];
const doctor = makeActor({ id: 20, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.CONSULT.ADD", "OPD.ADDENDUM.ADD", ...SECTION_RIGHTS] });
const reader = makeActor({ id: 21, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW"] });
const printer = makeActor({ id: 22, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.PRESCRIPTION.PRINT"] });

const visit = (extra = {}) => ({ id: 3, campusId: 1, visitNo: "OP0000003", patientId: 9, doctorId: 7, visitDate: today, status: "BOOKED", ...extra });
const consultation = (extra = {}) => ({ id: 30, campusId: 1, visitId: 3, patientId: 9, doctorId: 7, status: "IN_PROGRESS", chiefComplaint: null, clinicalNotes: null, advice: null, followUpDate: null, bpSystolic: null, bpDiastolic: null, pulse: null, temperatureC: null, spo2: null, weightKg: null, heightCm: null, ...extra });
const form = (extra = {}) => ({ chiefComplaint: "Fever for 2 days", clinicalNotes: "", advice: "", followUpDate: "", bpSystolic: "120", bpDiastolic: "80", pulse: "", temperatureC: "", spo2: "", weightKg: "", heightCm: "", diagnoses: ["Viral fever"], prescriptions: [], ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  doctors.findByUserId.mockImplementation(async (userId) => (userId === 20 ? 7 : null)); // actor 20 is doctor 7; the reader is no doctor
  visits.getVisit.mockResolvedValue(visit());
  repo.getByVisit.mockResolvedValue(null);
  repo.getByIdForUpdate.mockResolvedValue(consultation());
  repo.insertConsultation.mockResolvedValue(30);
  repo.markCompleted.mockResolvedValue(true);
  repo.insertAddendum.mockResolvedValue(5);
  repo.listDiagnoses.mockResolvedValue([]);
  repo.listPrescriptions.mockResolvedValue([]);
  repo.listProcedures.mockResolvedValue([]);
  repo.getAdmission.mockResolvedValue(null);
  repo.listAdmittingDepartments.mockResolvedValue([{ id: 5, name: "General Medicine" }]);
  repo.listAddenda.mockResolvedValue([]);
  visitService.markCompleted.mockResolvedValue(true);
  items.getItem.mockResolvedValue({ id: 4, campusId: 1, name: "Paracetamol 500 mg" });
});

authorizationCases({ name: "consultationService.start", right: "OPD.CONSULT.ADD", call: (a) => { doctors.findByUserId.mockResolvedValue(7); return consultationService.start(a, 3); }, untouched: () => expect(repo.insertConsultation).not.toHaveBeenCalled() });
authorizationCases({ name: "consultationService.saveDraft", right: "OPD.CONSULT.ADD", call: (a) => { doctors.findByUserId.mockResolvedValue(7); return consultationService.saveDraft(a, 30, form()); }, untouched: () => expect(repo.updateFields).not.toHaveBeenCalled() });
authorizationCases({ name: "consultationService.complete", right: "OPD.CONSULT.ADD", call: (a) => { doctors.findByUserId.mockResolvedValue(7); return consultationService.complete(a, 30, form()); }, untouched: () => expect(repo.markCompleted).not.toHaveBeenCalled() });
authorizationCases({ name: "consultationService.get", right: "OPD.CONSULT.VIEW", call: (a) => consultationService.get(a, 3), untouched: () => expect(visits.getVisit).not.toHaveBeenCalled() });
authorizationCases({ name: "consultationService.queue", right: "OPD.CONSULT.VIEW", call: (a) => consultationService.queue(a), untouched: () => expect(repo.listQueue).not.toHaveBeenCalled() });
authorizationCases({ name: "consultationService.addAddendum", right: "OPD.ADDENDUM.ADD", call: (a) => { repo.getByIdForUpdate.mockResolvedValue(consultation({ status: "COMPLETED" })); return consultationService.addAddendum(a, 30, { note: "Result back" }); }, untouched: () => expect(repo.insertAddendum).not.toHaveBeenCalled() });

describe("queue", () => {
  it("shows a doctor only their own visits, and nothing to a login that is not linked to a doctor", async () => {
    repo.listQueue.mockResolvedValue([]);
    repo.countQueueByStatus.mockResolvedValue({ WAITING: 0, IN_PROGRESS: 0, COMPLETED: 0 });
    expect(await consultationService.queue(doctor)).toMatchObject({ ownDoctorId: 7, canWork: true });
    expect(repo.listQueue).toHaveBeenLastCalledWith(1, today, 7, expect.objectContaining({ limit: expect.any(Number), offset: 0 }));
    repo.listQueue.mockClear();
    expect(await consultationService.queue(reader)).toMatchObject({ ownDoctorId: null, canWork: false, visits: [], total: 0 });
    expect(repo.listQueue).not.toHaveBeenCalled();
  });
});

describe("start", () => {
  it("opens the consultation of the doctor's own booked visit of today and audits it", async () => {
    expect(await consultationService.start(doctor, 3)).toEqual({ id: 30, visitId: 3 });
    expect(repo.insertConsultation).toHaveBeenCalledWith({ campusId: 1, visitId: 3, patientId: 9, doctorId: 7, createdBy: 20 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULTATION_STARTED", entityId: 30 }), TX);
  });

  it("returns the existing consultation instead of starting a second one", async () => {
    repo.getByVisit.mockResolvedValue(consultation());
    expect(await consultationService.start(doctor, 3)).toEqual({ id: 30, visitId: 3 });
    expect(repo.insertConsultation).not.toHaveBeenCalled();
  });

  it("refuses another doctor's visit, a login that is no doctor, a visit of another campus, and a cancelled, completed or future visit", async () => {
    visits.getVisit.mockResolvedValue(visit({ doctorId: 8 }));
    await expect(consultationService.start(doctor, 3)).rejects.toMatchObject({ status: 403 });
    visits.getVisit.mockResolvedValue(visit());
    await expect(consultationService.start(makeActor({ id: 22, permissions: ["OPD.CONSULT.ADD"] }), 3)).rejects.toMatchObject({ status: 403 });
    visits.getVisit.mockResolvedValue(visit({ campusId: 2 }));
    await expect(consultationService.start(doctor, 3)).rejects.toMatchObject({ code: "VISIT_NOT_FOUND", status: 404 });
    visits.getVisit.mockResolvedValue(visit({ status: "CANCELLED" }));
    await expect(consultationService.start(doctor, 3)).rejects.toThrow(/cancelled/);
    visits.getVisit.mockResolvedValue(visit({ status: "COMPLETED" }));
    await expect(consultationService.start(doctor, 3)).rejects.toThrow(/completed/);
    visits.getVisit.mockResolvedValue(visit({ visitDate: "2099-01-01" }));
    await expect(consultationService.start(doctor, 3)).rejects.toThrow(/today/);
    expect(repo.insertConsultation).not.toHaveBeenCalled();
  });
});

describe("get", () => {
  it("audits every read and says what the user may do", async () => {
    repo.getByVisit.mockResolvedValue(consultation());
    const r = await consultationService.get(doctor, 3);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULTATION_VIEWED", entityId: 30 }));
    expect(r).toMatchObject({ canEdit: true, canStart: false, canAddendum: false });
  });

  it("lets a reader read but not edit, and a doctor start a consultation that does not exist yet", async () => {
    repo.getByVisit.mockResolvedValue(consultation());
    expect(await consultationService.get(reader, 3)).toMatchObject({ canEdit: false, canStart: false });
    repo.getByVisit.mockResolvedValue(null);
    expect(await consultationService.get(doctor, 3)).toMatchObject({ canStart: true, consultation: null });
  });

  it("offers an addendum only on a completed consultation to a user with the addendum right", async () => {
    repo.getByVisit.mockResolvedValue(consultation({ status: "COMPLETED" }));
    expect(await consultationService.get(doctor, 3)).toMatchObject({ canEdit: false, canAddendum: true });
    expect(await consultationService.get(reader, 3)).toMatchObject({ canAddendum: false });
  });
});

describe("saveDraft", () => {
  it("replaces the lists, resolves a picked medicine's name from the item master, and audits field names only", async () => {
    await consultationService.saveDraft(doctor, 30, form({ prescriptions: [{ itemId: "4", medicineName: "ignored", dose: "500 mg", quantity: "10" }, { itemId: "", medicineName: "Herbal tonic" }] }));
    expect(repo.updateFields).toHaveBeenCalledWith(30, expect.objectContaining({ chiefComplaint: "Fever for 2 days", bpSystolic: 120, bpDiastolic: 80 }), 20, TX);
    expect(repo.replaceDiagnoses).toHaveBeenCalledWith(30, ["Viral fever"], TX);
    expect(repo.replacePrescriptions).toHaveBeenCalledWith(30, [expect.objectContaining({ itemId: 4, medicineName: "Paracetamol 500 mg" }), expect.objectContaining({ itemId: null, medicineName: "Herbal tonic" })], TX);
    const entry = auditService.record.mock.calls.at(-1)[0];
    expect(entry.eventType).toBe("CONSULTATION_SAVED");
    expect(entry.newValues.changed).toEqual(["chiefComplaint", "bpSystolic", "bpDiastolic"]);
    expect(JSON.stringify(entry)).not.toContain("Fever for 2 days"); // the clinical text is never in the audit row
  });

  it("refuses another doctor, a completed (locked) consultation, a follow-up before the visit and a medicine that does not exist", async () => {
    await expect(consultationService.saveDraft(reader, 30, form())).rejects.toMatchObject({ status: 403 });
    repo.getByIdForUpdate.mockResolvedValue(consultation({ doctorId: 8 }));
    await expect(consultationService.saveDraft(doctor, 30, form())).rejects.toMatchObject({ status: 403 });
    repo.getByIdForUpdate.mockResolvedValue(consultation({ status: "COMPLETED" }));
    await expect(consultationService.saveDraft(doctor, 30, form())).rejects.toThrow(/locked/);
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await expect(consultationService.saveDraft(doctor, 30, form({ followUpDate: "2000-01-01" }))).rejects.toThrow(/before the visit/);
    items.getItem.mockResolvedValue(null);
    await expect(consultationService.saveDraft(doctor, 30, form({ prescriptions: [{ itemId: "4" }] }))).rejects.toThrow(/not found/);
    expect(repo.updateFields).not.toHaveBeenCalled();
  });

  it("treats a consultation of another campus as not found", async () => {
    repo.getByIdForUpdate.mockResolvedValue(consultation({ campusId: 2 }));
    await expect(consultationService.saveDraft(doctor, 30, form())).rejects.toMatchObject({ code: "CONSULTATION_NOT_FOUND", status: 404 });
  });
});

describe("complete", () => {
  it("saves, locks the consultation and completes the visit in one transaction", async () => {
    expect(await consultationService.complete(doctor, 30, form())).toEqual({ id: 30, visitId: 3 });
    expect(repo.markCompleted).toHaveBeenCalledWith(30, 20, TX);
    expect(visitService.markCompleted).toHaveBeenCalledWith(TX, 3);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULTATION_COMPLETED", entityId: 30 }), TX);
  });

  it("needs a complaint and a diagnosis, and refuses a consultation that is already completed", async () => {
    await expect(consultationService.complete(doctor, 30, form({ chiefComplaint: "" }))).rejects.toThrow();
    await expect(consultationService.complete(doctor, 30, form({ diagnoses: [""] }))).rejects.toThrow();
    repo.getByIdForUpdate.mockResolvedValue(consultation({ status: "COMPLETED" }));
    await expect(consultationService.complete(doctor, 30, form())).rejects.toThrow(/already completed/);
    expect(repo.markCompleted).not.toHaveBeenCalled();
  });

  it("fails as a whole when the visit was cancelled meanwhile", async () => {
    visitService.markCompleted.mockResolvedValue(false);
    await expect(consultationService.complete(doctor, 30, form())).rejects.toMatchObject({ status: 409 });
  });

  it("fails when someone completed it first", async () => {
    repo.markCompleted.mockResolvedValue(false);
    await expect(consultationService.complete(doctor, 30, form())).rejects.toMatchObject({ status: 409 });
    expect(visitService.markCompleted).not.toHaveBeenCalled();
  });
});

describe("addAddendum", () => {
  it("adds a note to a completed consultation and audits it without the text", async () => {
    repo.getByIdForUpdate.mockResolvedValue(consultation({ status: "COMPLETED" }));
    expect(await consultationService.addAddendum(doctor, 30, { note: "Culture result: negative" })).toEqual({ id: 5 });
    expect(repo.insertAddendum).toHaveBeenCalledWith({ consultationId: 30, note: "Culture result: negative", createdBy: 20 }, TX);
    expect(JSON.stringify(auditService.record.mock.calls.at(-1)[0])).not.toContain("Culture");
  });

  it("refuses an addendum on a consultation that is still in progress", async () => {
    await expect(consultationService.addAddendum(doctor, 30, { note: "Result back" })).rejects.toThrow(/completed consultation/);
  });
});

describe("prescriptionDocument", () => {
  beforeEach(() => {
    doctors.getDoctor.mockResolvedValue({ id: 7, fullName: "Dr. A. Kumar", qualification: "MBBS", registrationNo: "KMC123" });
    patients.getPatientById.mockResolvedValue({ id: 9, fullName: "Ravi", uhid: "UH0000009" });
    repo.getByVisit.mockResolvedValue(consultation({ status: "COMPLETED", advice: "Rest", followUpDate: "2099-01-01" }));
    repo.listDiagnoses.mockResolvedValue(["Viral fever"]);
    repo.listPrescriptions.mockResolvedValue([{ itemId: 4, medicineName: "Paracetamol", dose: "500 mg", frequency: "1-0-1", duration: "5 days", quantity: 10, instructions: null }]);
  });

  it("returns what the printed prescription shows and audits the read", async () => {
    const doc = await consultationService.prescriptionDocument(printer, 3);
    expect(doc).toMatchObject({ diagnoses: ["Viral fever"], advice: "Rest", followUpDate: "2099-01-01" });
    expect(doc.prescriptions).toHaveLength(1);
    expect(doc.doctor.registrationNo).toBe("KMC123");
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PRESCRIPTION_VIEWED", entityId: 30 }));
  });

  it("includes the procedures requested", async () => {
    repo.listProcedures.mockResolvedValue([{ procedureId: 4, code: "PHYSIO", name: "Physiotherapy", schedule: "DAILY", sessions: 5, instructions: null }]);
    const doc = await consultationService.prescriptionDocument(printer, 3);
    expect(doc.procedures).toEqual([expect.objectContaining({ name: "Physiotherapy", schedule: "DAILY", sessions: 5 })]);
  });

  it("gives the billing or pharmacy counter a copy without the diagnosis, on their own right", async () => {
    const cashier = makeActor({ id: 41, permissions: ["BILL.PRINT"] });
    const doc = await consultationService.prescriptionDocument(cashier, 3, { counter: true });
    expect(doc.diagnoses).toEqual([]);
    expect(doc.prescriptions).toHaveLength(1);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PRESCRIPTION_VIEWED", summary: expect.stringContaining("at a counter") }));
  });

  it("refuses the counter copy to a login with neither the billing nor the pharmacy right", async () => {
    await expect(consultationService.prescriptionDocument(makeActor({ id: 42, permissions: ["BILL.ADD", "PHARM.ADD"] }), 3, { counter: true })).rejects.toMatchObject({ status: 403 });
  });

  it("is only for a completed consultation, and needs the view right", async () => {
    repo.getByVisit.mockResolvedValue(consultation());
    await expect(consultationService.prescriptionDocument(printer, 3)).rejects.toThrow(/after the consultation is completed/);
    repo.getByVisit.mockResolvedValue(null);
    await expect(consultationService.prescriptionDocument(printer, 3)).rejects.toThrow(/No consultation/);
    await expect(consultationService.prescriptionDocument(reader, 3)).rejects.toMatchObject({ status: 403 }); // the view right is not the print right
    await expect(consultationService.prescriptionDocument(makeActor({ id: 40, permissions: [] }), 3)).rejects.toMatchObject({ status: 403 });
  });
});

describe("favourite procedures and procedure requests", () => {

  it("saves the requested procedures with the draft", async () => {
    procedures.getProceduresForBill.mockResolvedValue([{ id: 4, code: "PHYSIO", isActive: true }]);
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await consultationService.saveDraft(doctor, 30, form({ procedures: [{ procedureId: "4", schedule: "DAILY", sessions: "5", instructions: "" }] }));
    expect(repo.replaceProcedures).toHaveBeenCalledWith(30, "PROCEDURE", [expect.objectContaining({ procedureId: 4, schedule: "DAILY", sessions: 5 })], TX);
  });

  it("refuses a procedure that is not found or inactive", async () => {
    procedures.getProceduresForBill.mockResolvedValue([]);
    await expect(consultationService.saveDraft(doctor, 30, form({ procedures: [{ procedureId: "4", schedule: "ONCE", sessions: "" }] }))).rejects.toThrow(/procedure/i);
  });

  it("marks a favourite for the doctor of the login, with an audit row", async () => {
    procedures.getProceduresForBill.mockResolvedValue([{ id: 4, code: "PHYSIO", isActive: true }]);
    repo.addFavoriteProcedure.mockResolvedValue(true);
    await consultationService.setFavoriteProcedure(doctor, 4, true);
    expect(repo.addFavoriteProcedure).toHaveBeenCalledWith(1, 7, 4, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "FAVORITE_PROCEDURE_ADDED" }), TX);
  });

  it("gives a login that is not a doctor no favourites", async () => {
    await expect(consultationService.setFavoriteProcedure(reader, 4, true)).rejects.toThrow();
  });
});

describe("IP admission request", () => {
  beforeEach(() => roomTypes.listActive.mockResolvedValue([{ id: 1, code: "GENERAL", name: "General ward" }]));

  const admission = { admissionType: "ELECTIVE", priority: "ROUTINE", departmentId: "5", bedCategory: "GENERAL", provisionalDiagnosis: "Pneumonia", reason: "Needs IV antibiotics", expectedStayDays: "4", insuranceType: "CASH", remarks: "" };

  it("saves the request with the draft, with the doctor of the consultation", async () => {
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await consultationService.saveDraft(doctor, 30, form({ admission }));
    expect(repo.replaceAdmission).toHaveBeenCalledWith(expect.objectContaining({ id: 30, doctorId: 7 }), expect.objectContaining({ admissionType: "ELECTIVE", departmentId: 5, expectedStayDays: 4 }), doctor.id, TX);
  });

  it("refuses a room type that is not an active one of the campus, but lets a stored request keep its own", async () => {
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await expect(consultationService.saveDraft(doctor, 30, form({ admission: { ...admission, bedCategory: "PENTHOUSE" } }))).rejects.toThrow(/active room type/);
    expect(repo.replaceAdmission).not.toHaveBeenCalled();
    roomTypes.listActive.mockResolvedValue([]);
    repo.getAdmission.mockResolvedValueOnce({ ...admission, departmentId: 5, expectedStayDays: 4, bedCategory: "GENERAL" });
    await consultationService.saveDraft(doctor, 30, form({ admission }));
    expect(repo.replaceAdmission).toHaveBeenCalled();
  });

  it("refuses a department that is not an active one of the campus", async () => {
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await expect(consultationService.saveDraft(doctor, 30, form({ admission: { ...admission, departmentId: "99" } }))).rejects.toThrow(/active department/);
    expect(repo.replaceAdmission).not.toHaveBeenCalled();
  });

  it("needs Add to request it, and Edit to change or withdraw a stored request", async () => {
    const adder = makeActor({ id: 27, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.CONSULT.ADD", "OPD.ADMISSION.VIEW", "OPD.ADMISSION.ADD"] });
    doctors.findByUserId.mockResolvedValue(7); // this user is the doctor of the visit
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await consultationService.saveDraft(adder, 30, form({ admission }));
    repo.getAdmission.mockResolvedValue({ admissionType: "ELECTIVE", priority: "ROUTINE", departmentId: 5, bedCategory: "GENERAL", provisionalDiagnosis: "Pneumonia", reason: "Needs IV antibiotics", expectedStayDays: 4, insuranceType: "CASH", remarks: null });
    await expect(consultationService.saveDraft(adder, 30, form({ admission: null }))).rejects.toMatchObject({ status: 403 });
    await expect(consultationService.saveDraft(adder, 30, form({ admission: { ...admission, reason: "Changed" } }))).rejects.toMatchObject({ status: 403 });
  });
});

describe("investigation requests", () => {
  it("saves investigations separately from procedures", async () => {
    procedures.getProceduresForBill.mockResolvedValue([{ id: 8, code: "CBC", name: "CBC", isActive: true, groupIsInvestigation: true }]);
    repo.getByIdForUpdate.mockResolvedValue(consultation());
    await consultationService.saveDraft(doctor, 30, form({ investigations: [{ procedureId: "8", schedule: "FASTING", sessions: "", instructions: "" }] }));
    expect(repo.replaceProcedures).toHaveBeenCalledWith(30, "INVESTIGATION", [expect.objectContaining({ procedureId: 8, schedule: "FASTING" })], TX);
    expect(repo.replaceProcedures).toHaveBeenCalledWith(30, "PROCEDURE", [], TX);
  });

  it("accepts any procedure in the Investigation and Diagnosis list, and refuses an investigation in the old procedure list", async () => {
    procedures.getProceduresForBill.mockResolvedValue([{ id: 4, code: "PHYSIO", name: "Physiotherapy", isActive: true, groupIsInvestigation: false }]);
    await expect(consultationService.saveDraft(doctor, 30, form({ investigations: [{ procedureId: "4", schedule: "ONCE", sessions: "" }] }))).resolves.toBeDefined();
    procedures.getProceduresForBill.mockResolvedValue([{ id: 8, code: "CBC", name: "CBC", isActive: true, groupIsInvestigation: true }]);
    await expect(consultationService.saveDraft(doctor, 30, form({ procedures: [{ procedureId: "8", schedule: "ONCE", sessions: "" }] }))).rejects.toThrow(/is an investigation/);
  });
});

describe("page-wise rights in the consultation", () => {
  const noEdit = makeActor({ id: 23, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.CONSULT.ADD", "OPD.PRESCRIPTION.VIEW", "OPD.PRESCRIPTION.ADD", "OPD.PROCEDURE.VIEW", "OPD.PROCEDURE.ADD"] });
  const noView = makeActor({ id: 24, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.CONSULT.ADD"] });
  const stored = { itemId: 4, medicineName: "Paracetamol 500 mg", dose: "500 mg", frequency: "1-0-1", duration: "5 days", quantity: 10, instructions: null };
  const sameLine = { itemId: "4", medicineName: "", dose: "500 mg", frequency: "1-0-1", duration: "5 days", quantity: "10", instructions: "" };

  beforeEach(() => {
    doctors.findByUserId.mockImplementation(async () => 7);
    items.getItem.mockResolvedValue({ id: 4, campusId: 1, name: "Paracetamol 500 mg" });
    repo.listPrescriptions.mockResolvedValue([stored]);
  });

  it("lets a user with Add append a medicine to the stored ones", async () => {
    await consultationService.saveDraft(noEdit, 30, form({ prescriptions: [sameLine, { ...sameLine, itemId: "", medicineName: "Herbal tonic" }] }));
    expect(repo.replacePrescriptions).toHaveBeenCalled();
  });

  it("refuses to change or remove a stored medicine without the Edit right", async () => {
    await expect(consultationService.saveDraft(noEdit, 30, form({ prescriptions: [{ ...sameLine, dose: "650 mg" }] }))).rejects.toMatchObject({ status: 403 });
    await expect(consultationService.saveDraft(noEdit, 30, form({ prescriptions: [] }))).rejects.toMatchObject({ status: 403 });
    expect(repo.replacePrescriptions).not.toHaveBeenCalled();
  });

  it("does not touch a section the user cannot view", async () => {
    await consultationService.saveDraft(noView, 30, form({ prescriptions: [], procedures: [] }));
    expect(repo.replacePrescriptions).not.toHaveBeenCalled();
    expect(repo.replaceProcedures).not.toHaveBeenCalled();
  });

  it("leaves a hidden section out of what the page gets", async () => {
    repo.getByVisit.mockResolvedValue(consultation());
    const record = await consultationService.get(noView, 3);
    expect(record.consultation.prescriptions).toEqual([]);
    expect(record.rights.prescription.view).toBe(false);
  });
});

describe("opSummary", () => {
  const viewer = makeActor({ id: 25, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.SUMMARY.VIEW", "OPD.SUMMARY.PRINT", "OPD.PRESCRIPTION.VIEW", "OPD.PROCEDURE.VIEW", "VISIT.VIEW"] });

  beforeEach(() => {
    doctors.getDoctor.mockResolvedValue({ id: 7, fullName: "Dr. A. Kumar" });
    patients.getPatientById.mockResolvedValue({ id: 9, fullName: "Ravi", uhid: "UH0000009" });
    repo.getByVisit.mockResolvedValue(consultation({ status: "COMPLETED", chiefComplaint: "Fever" }));
    repo.listDiagnoses.mockResolvedValue(["Viral fever"]);
    repo.listPrescriptions.mockResolvedValue([{ itemId: 4, medicineName: "Paracetamol", dose: "500 mg", frequency: "1-0-1", duration: "5 days", quantity: 10, instructions: null }]);
    repo.listProcedures.mockResolvedValue([{ procedureId: 4, code: "PHYSIO", name: "Physiotherapy", schedule: "DAILY", sessions: 5, instructions: null }]);
    repo.listDispensedByLine.mockResolvedValue([6]);
    repo.listBillNoByProcedureLine.mockResolvedValue(["IN0000007"]);
    visitService.get.mockResolvedValue({ registrationFee: "0.00", consultationFee: "300.00", totalAmount: "300.00", heldAmount: "300.00", balance: "0.00", status: "BOOKED" });
  });

  it("puts what was dispensed and what was billed next to the medicines and procedures, and audits the read", async () => {
    const doc = await consultationService.opSummary(viewer, 3);
    expect(doc.consultation.prescriptions[0]).toMatchObject({ medicineName: "Paracetamol", dispensed: 6 });
    expect(doc.consultation.procedures[0]).toMatchObject({ name: "Physiotherapy", billNo: "IN0000007" });
    expect(doc.charges).toMatchObject({ consultationFee: "300.00", balance: "0.00" });
    expect(doc.canPrint).toBe(true);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "OP_SUMMARY_VIEWED", entityId: 30 }));
  });

  it("needs its own View right and a completed consultation", async () => {
    await expect(consultationService.opSummary(reader, 3)).rejects.toMatchObject({ status: 403 });
    repo.getByVisit.mockResolvedValue(consultation());
    await expect(consultationService.opSummary(viewer, 3)).rejects.toThrow(/after the consultation is completed/);
  });

  it("leaves out a section the user cannot view, and the fees when the visit right is missing", async () => {
    const limited = makeActor({ id: 26, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.SUMMARY.VIEW"] });
    visitService.get.mockRejectedValue(Object.assign(new Error("no"), { code: "FORBIDDEN" }));
    const doc = await consultationService.opSummary(limited, 3);
    expect(doc.consultation.prescriptions).toEqual([]);
    expect(doc.consultation.procedures).toEqual([]);
    expect(doc.charges).toBeNull();
    expect(doc.canPrint).toBe(false);
  });
});
