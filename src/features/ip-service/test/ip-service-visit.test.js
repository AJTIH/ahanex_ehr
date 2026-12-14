import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/consultation-fee/services/feeService", () => ({ feeService: { quote: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn(async () => ({ formatted: "SE000001" })) } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn(), listDoctors: vi.fn() }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ getProceduresForBill: vi.fn(), listProcedures: vi.fn() }));
vi.mock("@/features/ip-service/repositories/ipServiceRepository", () => ({
  getAdmissionForService: vi.fn(),
  lockAdmission: vi.fn(),
  findSameDayVisit: vi.fn(),
  isVisitProcedure: vi.fn(),
  getPatientCategory: vi.fn(),
  insertBatch: vi.fn(),
  insertEntry: vi.fn(),
  getEntryForUpdate: vi.fn(),
  cancelEntry: vi.fn(),
  moveOrder: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const repo = await import("@/features/ip-service/repositories/ipServiceRepository");
const { feeService } = await import("@/features/consultation-fee/services/feeService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { AppError } = await import("@/lib/errors");
const { ipServiceService } = await import("@/features/ip-service/services/ipServiceService");

const ALL = ["IP.VISIT.ADD", "IP.VISIT.CANCEL.ADD", "IP.SERVICE.EDIT"];
const clerk = makeActor({ id: 90, permissions: ALL });
const noDiscount = makeActor({ id: 91, permissions: ["IP.VISIT.ADD"] });
const round = { id: 4, code: "ROUND", name: "Ward round", groupName: "Visits", categoryName: "IP visit fee", rate: "300.00", minAmount: "200.00", maxAmount: "400.00", isActive: true };
const visit = (extra = {}) => ({ requestId: "3f1c9f0e-5b0a-4d5c-9a52-0e0c2f6a1b11", directFee: "CHARGE", doctorId: 7, rate: "250", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForService.mockResolvedValue({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: "2020-01-01T00:00:00.000Z" });
  repo.findSameDayVisit.mockResolvedValue(null);
  repo.isVisitProcedure.mockResolvedValue(true);
  repo.insertBatch.mockResolvedValue(31);
  repo.insertEntry.mockResolvedValue(21);
  repo.cancelEntry.mockResolvedValue(true);
  doctors.listDoctors.mockResolvedValue([{ id: 7, fullName: "Dr. Rao" }]);
  procedures.getProceduresForBill.mockResolvedValue([round]);
  feeService.quote.mockResolvedValue({ amount: "300.00" });
});

authorizationCases({ name: "ipServiceService.enterVisit", right: "IP.VISIT.ADD", call: (a) => ipServiceService.enterVisit(a, 70, visit()), untouched: () => expect(repo.insertBatch).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.cancelVisit", right: "IP.VISIT.CANCEL.ADD", call: (a) => { repo.getEntryForUpdate.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, orderId: null, status: "ACTIVE", procedureId: null, surgeryId: null, amount: "300.00", netAmount: "300.00", discountAmount: "0.00" }); return ipServiceService.cancelVisit(a, 21, { reason: "Wrong doctor" }); }, untouched: () => expect(repo.getEntryForUpdate).not.toHaveBeenCalled() });

describe("enterVisit", () => {
  it("saves a consultation charge with no procedure and does not ask the OP fee master", async () => {
    const result = await ipServiceService.enterVisit(clerk, 70, visit());
    expect(result).toEqual({ id: 31, serviceNo: "SE000001", lineId: 21, netAmount: "250.00" });
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ procedureId: null, procedureCode: "CONS", procedureName: "IP consultation charge", groupName: "Consulting fees", categoryName: "Consulting fees", quantity: 1, amount: "250.00" }), TX);
    expect(feeService.quote).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_VISIT_ENTERED", entityId: 31 }), TX);
  });

  it("locks the admission before looking for the same day's visit, and refuses a second one without taking a number", async () => {
    repo.findSameDayVisit.mockResolvedValue(5);
    await expect(ipServiceService.enterVisit(clerk, 70, visit())).rejects.toMatchObject({ status: 409, code: "IP_VISIT_ALREADY_ENTERED" });
    expect(repo.lockAdmission.mock.invocationCallOrder[0]).toBeLessThan(repo.findSameDayVisit.mock.invocationCallOrder[0]);
    expect(numberingService.issue).not.toHaveBeenCalled();
  });

  it("checks the clinic day of the visit's time", async () => {
    await ipServiceService.enterVisit(clerk, 70, visit({ performedDate: "2021-05-03", performedTime: "00:01" }));
    expect(repo.findSameDayVisit).toHaveBeenCalledWith({ admissionId: 70, doctorId: 7, procedureId: null, date: "2021-05-03" }, TX);
  });

  it("saves a visit type through the service rules, and refuses a procedure that is not one", async () => {
    await ipServiceService.enterVisit(clerk, 70, visit({ directFee: null, procedureId: 4, rate: "300" }));
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ procedureId: 4, procedureCode: "ROUND", batchId: 31 }), TX);
    await expect(ipServiceService.enterVisit(clerk, 70, visit({ directFee: null, procedureId: 4, rate: "900" }))).rejects.toThrow(/rate must be between/);
    repo.isVisitProcedure.mockResolvedValue(false);
    await expect(ipServiceService.enterVisit(clerk, 70, visit({ directFee: null, procedureId: 4 }))).rejects.toThrow("This is not a visit type.");
  });

  it("refuses an unknown doctor, a discount without the right, and a repeated save", async () => {
    await expect(ipServiceService.enterVisit(clerk, 70, visit({ doctorId: 99 }))).rejects.toThrow("Choose an active doctor");
    await expect(ipServiceService.enterVisit(noDiscount, 70, visit({ discountPercent: "10", discountReason: "Staff" }))).rejects.toMatchObject({ status: 403 });
    expect(repo.insertBatch).not.toHaveBeenCalled();
    repo.insertBatch.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipServiceService.enterVisit(clerk, 70, visit())).rejects.toMatchObject({ status: 409, message: "This visit was already saved." });
  });
});

describe("cancelVisit", () => {
  const entry = (extra = {}) => ({ id: 21, campusId: 1, admissionId: 70, orderId: null, procedureId: null, procedureCode: "CONS", netAmount: "250.00", ...extra });

  it("cancels a visit line", async () => {
    repo.getEntryForUpdate.mockResolvedValue(entry());
    await expect(ipServiceService.cancelVisit(clerk, 21, { reason: "Wrong doctor" })).resolves.toEqual({ admissionId: 70 });
  });

  it("refuses an ordinary service line", async () => {
    repo.getEntryForUpdate.mockResolvedValue(entry({ procedureId: 5 }));
    repo.isVisitProcedure.mockResolvedValue(false);
    await expect(ipServiceService.cancelVisit(clerk, 21, { reason: "Wrong doctor" })).rejects.toThrow("This line is not a doctor visit.");
    expect(repo.cancelEntry).not.toHaveBeenCalled();
  });
});

describe("a surgery line", () => {
  it("cannot be cancelled as a doctor visit", async () => {
    repo.getEntryForUpdate.mockResolvedValue({ id: 22, campusId: 1, admissionId: 70, procedureId: null, surgeryId: 3 });
    await expect(ipServiceService.cancelVisit(clerk, 22, { reason: "Wrong entry" })).rejects.toThrow("This line is not a doctor visit.");
    expect(repo.cancelEntry).not.toHaveBeenCalled();
  });
});
