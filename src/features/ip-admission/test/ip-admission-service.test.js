import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, grantAlso, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ listDoctors: vi.fn() }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ listRows: vi.fn() }));
vi.mock("@/features/consultation/services/consultationService", () => ({
  consultationService: { pendingAdmissionRequests: vi.fn(), admissionRequest: vi.fn(), closeAdmissionRequest: vi.fn(), admissionDepartmentsFor: vi.fn() },
}));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { availableBeds: vi.fn(async () => []), bedsForPicker: vi.fn(async () => []), allocateInTransaction: vi.fn(), releaseForCancelledAdmission: vi.fn(), forAdmission: vi.fn(async () => ({ current: null, stays: [] })) } }));
vi.mock("@/features/ip-admission/repositories/ipAdmissionRepository", () => ({
  insertAdmission: vi.fn(),
  getAdmission: vi.fn(),
  lockAdmission: vi.fn(),
  listAdmissions: vi.fn(),
  findStandingAdmission: vi.fn(),
  updateAdmission: vi.fn(),
  markCancelled: vi.fn(),
  insertDocumentRows: vi.fn(),
  listDocuments: vi.fn(),
  setDocument: vi.fn(),
  counts: vi.fn(),
}));

const numbering = await import("@/features/numbering-series/services/numberingService");
const patients = await import("@/features/patient/repositories/patientRepository");
const doctors = await import("@/features/doctor/repositories/doctorRepository");
const masters = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const { consultationService } = await import("@/features/consultation/services/consultationService");
const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");
const repo = await import("@/features/ip-admission/repositories/ipAdmissionRepository");
const { auditService } = await import("@/services/auditService");
const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");

const ALL = ["IP.BEDALLOC.ADD", "IP.ACCESS", "IP.REQUEST.ACCESS", "IP.REQUEST.VIEW", "IP.REQUEST.EDIT", "IP.ADMISSION.ACCESS", "IP.ADMISSION.VIEW", "IP.ADMISSION.ADD", "IP.ADMISSION.EDIT", "IP.ADMISSION.PRINT", "IP.ADMISSION.CANCEL.ADD"];
const desk = makeActor({ id: 50, permissions: ALL });
const today = todayInClinic();

const form = (extra = {}) => ({
  patientId: 9, requestId: null, bedId: 12, admittedDate: today, admittedTime: "00:01", admissionType: "ELECTIVE", admissionSource: "OP", departmentId: 5, admittingDoctorId: 7, consultantDoctorId: 7,
  referringDoctorName: "", provisionalDiagnosis: "Pneumonia", admissionReason: "IV antibiotics", bystanderName: "Anil", bystanderRelationshipId: null, bystanderMobile: "9876543210", bystanderAddress: "", insuranceType: "CASH", expectedDischargeDate: "", ...extra,
});
const stored = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: `${today}T00:01:00.000Z`, consultantDoctorId: 7, referringDoctorName: null, provisionalDiagnosis: "Pneumonia", admissionReason: "IV antibiotics", bystanderName: "Anil", bystanderRelationshipId: null, bystanderMobile: "9876543210", bystanderAddress: null, insuranceType: "CASH", expectedDischargeDate: null, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  patients.getPatientById.mockResolvedValue({ id: 9, campusId: 1, isActive: true, fullName: "Ravi", uhid: "UH9" });
  consultationService.admissionDepartmentsFor.mockResolvedValue([{ id: 5, name: "General Medicine" }]);
  doctors.listDoctors.mockResolvedValue([{ id: 7, fullName: "Dr. Rao", speciality: "Medicine" }]);
  masters.listRows.mockResolvedValue([{ id: 2, name: "Spouse", is_active: 1 }]);
  repo.findStandingAdmission.mockResolvedValue(null);
  repo.insertAdmission.mockResolvedValue(70);
  numbering.numberingService.issue.mockResolvedValue({ number: 1, formatted: "IP000001" });
  repo.lockAdmission.mockResolvedValue(stored());
  repo.getAdmission.mockResolvedValue(stored());
  repo.listDocuments.mockResolvedValue([]);
  repo.markCancelled.mockResolvedValue(true);
  repo.setDocument.mockResolvedValue(true);
});

authorizationCases({ name: "ipAdmissionService.admit", right: "IP.ADMISSION.ADD", call: (a) => ipAdmissionService.admit(a, form()), untouched: () => expect(repo.insertAdmission).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdmissionService.list", right: "IP.ADMISSION.VIEW", call: (a) => { repo.listAdmissions.mockResolvedValue([]); return ipAdmissionService.list(a); }, untouched: () => expect(repo.listAdmissions).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdmissionService.requests", right: "IP.REQUEST.VIEW", call: (a) => { consultationService.pendingAdmissionRequests.mockResolvedValue([]); return ipAdmissionService.requests(a); }, untouched: () => expect(consultationService.pendingAdmissionRequests).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdmissionService.cancel", right: "IP.ADMISSION.CANCEL.ADD", call: (a) => ipAdmissionService.cancel(a, 70, { reason: "Wrong patient" }), untouched: () => expect(repo.markCancelled).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdmissionService.printDocument", right: "IP.ADMISSION.PRINT", call: (a) => ipAdmissionService.printDocument(grantAlso(a, ["IP.ADMISSION.VIEW"]), 70), untouched: () => expect(repo.getAdmission).not.toHaveBeenCalled() });

describe("admit", () => {
  it("issues the IP number, saves the admission and the six document rows, and audits, in one transaction", async () => {
    expect(await ipAdmissionService.admit(desk, form())).toEqual({ id: 70, ipNo: "IP000001" });
    expect(numbering.numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "IP_ADMISSION" });
    expect(repo.insertAdmission).toHaveBeenCalledWith(expect.objectContaining({ ipNo: "IP000001", patientId: 9, requestId: null, createdBy: desk.id }), TX);
    expect(repo.insertDocumentRows).toHaveBeenCalledWith(70, ["CONSENT", "PATIENT_ID", "INSURANCE", "INITIAL_ASSESSMENT", "DOCTOR_NOTES", "DECLARATION"], TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ADMISSION_CREATED", entityId: 70 }), TX);
  });

  it("closes the doctor's request as ADMITTED and links the visit, in the same transaction", async () => {
    consultationService.closeAdmissionRequest.mockResolvedValue({ id: 3, patientId: 9, visitId: 21 });
    await ipAdmissionService.admit(desk, form({ requestId: 3 }));
    expect(consultationService.closeAdmissionRequest).toHaveBeenCalledWith(desk, TX, 3, { status: "ADMITTED" });
    expect(repo.insertAdmission).toHaveBeenCalledWith(expect.objectContaining({ requestId: 3, visitId: 21 }), TX);
  });

  it("refuses a request that belongs to another patient", async () => {
    consultationService.closeAdmissionRequest.mockResolvedValue({ id: 3, patientId: 99, visitId: 21 });
    await expect(ipAdmissionService.admit(desk, form({ requestId: 3 }))).rejects.toThrow(/another patient/);
    expect(repo.insertAdmission).not.toHaveBeenCalled();
  });

  it("refuses a second standing admission for the same patient", async () => {
    repo.findStandingAdmission.mockResolvedValue({ id: 60, ipNo: "IP000000" });
    await expect(ipAdmissionService.admit(desk, form())).rejects.toMatchObject({ status: 409, message: expect.stringContaining("IP000000") });
    expect(repo.insertAdmission).not.toHaveBeenCalled();
  });

  it("refuses a future time, an unknown department or doctor, an inactive patient and a discharge before the admission", async () => {
    await expect(ipAdmissionService.admit(desk, form({ admittedDate: "2999-01-01" }))).rejects.toThrow(/future/);
    await expect(ipAdmissionService.admit(desk, form({ departmentId: 99 }))).rejects.toThrow(/department/);
    await expect(ipAdmissionService.admit(desk, form({ admittingDoctorId: 99 }))).rejects.toThrow(/admitting doctor/);
    await expect(ipAdmissionService.admit(desk, form({ expectedDischargeDate: "2000-01-01" }))).rejects.toThrow(/before the admission/);
    patients.getPatientById.mockResolvedValue({ id: 9, campusId: 1, isActive: false });
    await expect(ipAdmissionService.admit(desk, form())).rejects.toThrow(/inactive/);
    expect(repo.insertAdmission).not.toHaveBeenCalled();
  });
});

describe("beds", () => {
  it("gives the new admission its bed in the same transaction", async () => {
    await ipAdmissionService.admit(desk, form({ bedId: 12 }));
    expect(ipBedService.allocateInTransaction).toHaveBeenCalledWith(desk, TX, { admissionId: 70, bedId: 12 });
  });

  it("refuses an admission with no bed chosen, and touches nothing", async () => {
    await expect(ipAdmissionService.admit(desk, form({ bedId: null }))).rejects.toThrow(/Choose a bed/);
    expect(repo.insertAdmission).not.toHaveBeenCalled();
    expect(ipBedService.allocateInTransaction).not.toHaveBeenCalled();
  });

  it("frees the bed when an admission is cancelled", async () => {
    await ipAdmissionService.cancel(desk, 70, { reason: "Wrong patient" });
    expect(ipBedService.releaseForCancelledAdmission).toHaveBeenCalledWith(desk, TX, 70);
  });
});

describe("update, documents and cancel", () => {
  it("audits the names of the fields that changed, never their values", async () => {
    const result = await ipAdmissionService.update(desk, 70, { consultantDoctorId: 7, referringDoctorName: "", provisionalDiagnosis: "Pneumonia", admissionReason: "IV antibiotics", bystanderName: "Anil K", bystanderRelationshipId: null, bystanderMobile: "9876543210", bystanderAddress: "", insuranceType: "INSURANCE", expectedDischargeDate: "" });
    expect(result.changed.sort()).toEqual(["bystanderName", "insuranceType"]);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ADMISSION_UPDATED", newValues: { changed: expect.any(Array) } }), TX);
  });

  it("will not change a cancelled admission or its documents", async () => {
    repo.lockAdmission.mockResolvedValue(stored({ status: "CANCELLED" }));
    await expect(ipAdmissionService.setDocument(desk, 70, { kind: "CONSENT", received: true })).rejects.toThrow(/cancelled/);
    await expect(ipAdmissionService.cancel(desk, 70, { reason: "Wrong patient" })).rejects.toThrow(/already cancelled/);
  });

  it("is a 404 for an admission of another campus", async () => {
    repo.getAdmission.mockResolvedValue(stored({ campusId: 2 }));
    await expect(ipAdmissionService.get(desk, 70)).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND", status: 404 });
  });

  it("cancels with the reason and keeps the record", async () => {
    await ipAdmissionService.cancel(desk, 70, { reason: "Wrong patient" });
    expect(repo.markCancelled).toHaveBeenCalledWith(70, { userId: desk.id, reason: "Wrong patient" }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ADMISSION_CANCELLED" }), TX);
  });
});
