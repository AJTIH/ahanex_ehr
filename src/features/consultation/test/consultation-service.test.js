import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn(), getDoctor: vi.fn() }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/visit/repositories/visitRepository", () => ({ getVisit: vi.fn() }));
vi.mock("@/features/visit/services/visitService", () => ({ visitService: { markCompleted: vi.fn() } }));
vi.mock("@/features/consultation/repositories/consultationRepository", () => ({
  getByVisit: vi.fn(),
  getByIdForUpdate: vi.fn(),
  insertConsultation: vi.fn(),
  updateFields: vi.fn(),
  markCompleted: vi.fn(),
  replaceDiagnoses: vi.fn(),
  replacePrescriptions: vi.fn(),
  listDiagnoses: vi.fn(),
  listPrescriptions: vi.fn(),
  listAddenda: vi.fn(),
  insertAddendum: vi.fn(),
  listQueue: vi.fn(),
  listHistory: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const patients = await import("@/features/patient/repositories/patientRepository");
const items = await import("@/features/inventory/repositories/masterRepository");
const visits = await import("@/features/visit/repositories/visitRepository");
const { visitService } = await import("@/features/visit/services/visitService");
const repo = await import("@/features/consultation/repositories/consultationRepository");
const { auditService } = await import("@/services/auditService");
const { consultationService } = await import("@/features/consultation/services/consultationService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");

const today = todayInClinic();
const doctor = makeActor({ id: 20, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.CONSULT.ADD", "OPD.ADDENDUM.ADD"] });
const reader = makeActor({ id: 21, permissions: ["OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW"] });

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
  it("shows a doctor only their own visits, and everyone's to a reader who is not a doctor", async () => {
    repo.listQueue.mockResolvedValue([]);
    expect(await consultationService.queue(doctor)).toMatchObject({ ownDoctorId: 7, canWork: true });
    expect(repo.listQueue).toHaveBeenLastCalledWith(1, today, 7);
    expect(await consultationService.queue(reader)).toMatchObject({ ownDoctorId: null, canWork: false });
    expect(repo.listQueue).toHaveBeenLastCalledWith(1, today, null);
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
    const doc = await consultationService.prescriptionDocument(reader, 3);
    expect(doc).toMatchObject({ diagnoses: ["Viral fever"], advice: "Rest", followUpDate: "2099-01-01" });
    expect(doc.prescriptions).toHaveLength(1);
    expect(doc.doctor.registrationNo).toBe("KMC123");
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PRESCRIPTION_VIEWED", entityId: 30 }));
  });

  it("is only for a completed consultation, and needs the view right", async () => {
    repo.getByVisit.mockResolvedValue(consultation());
    await expect(consultationService.prescriptionDocument(reader, 3)).rejects.toThrow(/after the consultation is completed/);
    repo.getByVisit.mockResolvedValue(null);
    await expect(consultationService.prescriptionDocument(reader, 3)).rejects.toThrow(/No consultation/);
    await expect(consultationService.prescriptionDocument(makeActor({ id: 40, permissions: [] }), 3)).rejects.toMatchObject({ status: 403 });
  });
});
