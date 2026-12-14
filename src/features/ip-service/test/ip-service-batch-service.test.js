import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository", () => ({ getLive: vi.fn(async () => null) }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/consultation-fee/services/feeService", () => ({ feeService: { quote: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn(async () => ({ formatted: "SE000001" })) } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn(), listDoctors: vi.fn() }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ getProceduresForBill: vi.fn(), listProcedures: vi.fn() }));
vi.mock("@/features/ip-service/repositories/ipServiceRepository", () => ({
  insertOrder: vi.fn(),
  listOrders: vi.fn(),
  getOrderForUpdate: vi.fn(),
  moveOrder: vi.fn(),
  insertEntry: vi.fn(),
  listEntries: vi.fn(),
  getEntryForUpdate: vi.fn(),
  cancelEntry: vi.fn(),
  setDiscount: vi.fn(),
  getAdmissionForService: vi.fn(),
  countEntryBatches: vi.fn(),
  listEntryBatches: vi.fn(),
  searchStanding: vi.fn(),
  getAdmissionCard: vi.fn(),
  isVisitProcedure: vi.fn(),
  findStandingByNumber: vi.fn(),
  listDepartments: vi.fn(),
  insertBatch: vi.fn(),
  listBatches: vi.fn(),
  getBatch: vi.fn(),
  listEntriesOfBatch: vi.fn(),
  getPatientForSlip: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const repo = await import("@/features/ip-service/repositories/ipServiceRepository");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { ipServiceService } = await import("@/features/ip-service/services/ipServiceService");

const REQUEST = "3f1c9f0e-5b0a-4d5c-9a52-0e0c2f6a1b11";
const ALL = ["IP.SERVICE.ACCESS", "IP.SERVICE.VIEW", "IP.SERVICE.ADD", "IP.SERVICE.EDIT", "IP.SERVICE.CANCEL.ADD", "IP.SERVICE.ORDER.ADD", "IP.SERVICE.PRINT"];
const clerk = makeActor({ id: 90, permissions: ALL });
const noDiscount = makeActor({ id: 91, permissions: ALL.filter((p) => p !== "IP.SERVICE.EDIT") });

const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: "2020-01-01T00:00:00.000Z", consultantDoctorId: 7, ...extra });
const physio = { id: 4, code: "PHYSIO", name: "Physiotherapy", groupName: "Physiotherapy", categoryName: "Sessions", rate: "300.00", minAmount: "200.00", maxAmount: "400.00", isActive: true };
const lab = { id: 5, code: "CBC", name: "Complete blood count", groupName: "Laboratory", categoryName: "Haematology", rate: "150.00", minAmount: "100.00", maxAmount: "200.00", isActive: true };
const row = (extra = {}) => ({ procedureId: 4, quantity: 2, rate: "300", ...extra });
const batch = (rows = [row()], extra = {}) => ({ requestId: REQUEST, rows, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForService.mockResolvedValue(admission());
  procedures.getProceduresForBill.mockImplementation(async (_c, ids) => [physio, lab].filter((p) => ids.includes(p.id)));
  repo.insertBatch.mockResolvedValue(31);
  let n = 20;
  repo.insertEntry.mockImplementation(async () => ++n);
  repo.moveOrder.mockResolvedValue(true);
  repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 70, procedureId: 4, status: "ORDERED" });
  doctors.listDoctors.mockResolvedValue([{ id: 7, fullName: "Dr. Rao" }]);
  repo.listDepartments.mockResolvedValue([{ id: 5, name: "General Medicine" }]);
  repo.listBatches.mockResolvedValue([]);
  repo.listEntries.mockResolvedValue([]);
  repo.listOrders.mockResolvedValue([]);
  procedures.listProcedures.mockResolvedValue([]);
});

authorizationCases({ name: "ipServiceService.enterBatch", right: "IP.SERVICE.ADD", call: (a) => ipServiceService.enterBatch(a, 70, batch()), untouched: () => expect(repo.insertBatch).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.slip", right: "IP.SERVICE.PRINT", call: (a) => { repo.getBatch.mockResolvedValue({ id: 31, campusId: 1, admissionId: 70, serviceNo: "SE000001" }); repo.listEntriesOfBatch.mockResolvedValue([]); repo.getPatientForSlip.mockResolvedValue({ ipNo: "IP000001" }); return ipServiceService.slip(a, 31); }, untouched: () => expect(repo.getBatch).not.toHaveBeenCalled() });

describe("enterBatch", () => {
  it("takes the number, writes the header and a line for each row under it, and audits", async () => {
    const result = await ipServiceService.enterBatch(clerk, 70, batch([row(), row({ procedureId: 5, quantity: 1, rate: "150", doctorId: 7 })]));
    expect(result).toEqual({ id: 31, serviceNo: "SE000001", lineIds: [21, 22], totals: { gross: "750.00", discount: "0.00", net: "750.00" } });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "IP_SERVICE" });
    expect(repo.insertBatch).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, serviceNo: "SE000001", requestId: REQUEST, createdBy: clerk.id }), TX);
    expect(repo.insertEntry).toHaveBeenCalledTimes(2);
    expect(repo.insertEntry).toHaveBeenNthCalledWith(1, expect.objectContaining({ batchId: 31, procedureCode: "PHYSIO", quantity: 2, amount: "600.00", netAmount: "600.00" }), TX);
    expect(repo.insertEntry).toHaveBeenNthCalledWith(2, expect.objectContaining({ batchId: 31, procedureCode: "CBC", doctorId: 7, amount: "150.00" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_SERVICE_BATCH_ENTERED", entityType: "ip_service_batches", entityId: 31 }), TX);
  });

  it("a refused row names itself and the error carries the refusal's status, so nothing is kept (review focus 1)", async () => {
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row(), row({ rate: "900" })]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^Row 2: Physiotherapy: the rate must be between/) });
    // The transaction rejected as a whole: the helper rolls back everything written inside it.
    expect(repo.insertEntry).toHaveBeenCalledTimes(1);
  });

  it("an order is moved to performed once, and a lost race rolls the save back with a conflict (review focus 2)", async () => {
    await ipServiceService.enterBatch(clerk, 70, batch([row({ orderId: 11 })]));
    expect(repo.moveOrder).toHaveBeenCalledWith(11, "ORDERED", "PERFORMED", {}, TX);
    repo.moveOrder.mockResolvedValue(false);
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ orderId: 11 })]))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/^Row 1: That order was just handled/) });
  });

  it("refuses an order of another admission or for another service", async () => {
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 99, procedureId: 4, status: "ORDERED" });
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ orderId: 11 })]))).rejects.toThrow(/Row 1: That order is not this admission's/);
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 70, procedureId: 5, status: "ORDERED" });
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ orderId: 11 })]))).rejects.toThrow(/does not match the order/);
  });

  it("a discount needs the discount right, checked before anything is written (review focus 3)", async () => {
    const discounted = batch([row({ discountPercent: "10", discountReason: "Staff patient" })]);
    await expect(ipServiceService.enterBatch(noDiscount, 70, discounted)).rejects.toMatchObject({ status: 403 });
    expect(numberingService.issue).not.toHaveBeenCalled();
    expect(repo.insertBatch).not.toHaveBeenCalled();
  });

  it("with the right, the discount, the net and the reason are worked out on the server", async () => {
    const result = await ipServiceService.enterBatch(clerk, 70, batch([row({ discountPercent: "10", discountReason: "Staff patient" })]));
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ amount: "600.00", discountAmount: "60.00", discountReason: "Staff patient", netAmount: "540.00" }), TX);
    expect(result.totals).toEqual({ gross: "600.00", discount: "60.00", net: "540.00" });
  });

  it("a discount without a reason is refused by the schema, naming the row", async () => {
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row(), row({ discountPercent: "5" })]))).rejects.toThrow("Row 2: Give the reason for the discount.");
  });

  it("refuses a row dated in the future or before the admission (review focus 5)", async () => {
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ performedDate: "2099-01-01", performedTime: "10:00" })]))).rejects.toThrow("Row 1: The time cannot be in the future.");
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ performedDate: "2019-12-31", performedTime: "10:00" })]))).rejects.toThrow("Row 1: The time cannot be before the admission.");
    expect(repo.insertBatch).not.toHaveBeenCalled();
  });

  it("gives each row the entry's time unless it has its own", async () => {
    await ipServiceService.enterBatch(clerk, 70, batch([row(), row({ performedDate: "2021-05-02", performedTime: "08:00" })], { entryDate: "2021-05-03", entryTime: "09:30" }));
    const times = repo.insertEntry.mock.calls.map((c) => c[0].performedAt);
    expect(times).toEqual(["2021-05-03 04:00:00.000", "2021-05-02 02:30:00.000"]);
    expect(repo.insertBatch).toHaveBeenCalledWith(expect.objectContaining({ entryAt: "2021-05-03 04:00:00.000" }), TX);
  });

  it("refuses a doctor or department of another campus, naming the row", async () => {
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ doctorId: 99 })]))).rejects.toThrow("Row 1: Choose an active doctor of this campus.");
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ departmentId: 99 })]))).rejects.toThrow("Row 1: Choose an active department of this campus.");
    expect(repo.insertBatch).not.toHaveBeenCalled();
  });

  it("refuses an admission that does not stand or of another campus", async () => {
    repo.getAdmissionForService.mockResolvedValue(admission({ status: "DISCHARGED" }));
    await expect(ipServiceService.enterBatch(clerk, 70, batch())).rejects.toThrow(/stands/);
    repo.getAdmissionForService.mockResolvedValue(admission({ campusId: 2 }));
    await expect(ipServiceService.enterBatch(clerk, 70, batch())).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND" });
  });

  it("a second save with the same request id is a conflict (review focus 4)", async () => {
    repo.insertBatch.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipServiceService.enterBatch(clerk, 70, batch())).rejects.toMatchObject({ status: 409, message: "This service entry was already saved." });
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses nothing-to-save and an order used twice before touching the database", async () => {
    await expect(ipServiceService.enterBatch(clerk, 70, batch([]))).rejects.toThrow("Add at least one service.");
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row({ orderId: 11 }), row({ orderId: 11 })]))).rejects.toThrow("Row 2: That order is already in this entry.");
    expect(repo.getAdmissionForService).not.toHaveBeenCalled();
  });
});

describe("forAdmission with numbered entries", () => {
  const line = (id, batchId, status = "ACTIVE", net = "100.00") => ({ id, batchId, status, performedAt: `2026-12-0${id}T04:00:00.000Z`, amount: net, discountAmount: "0.00", netAmount: net });

  it("groups the lines under their service entry with the totals of the lines that stand, and lists the earlier ones apart", async () => {
    repo.listBatches.mockResolvedValue([{ id: 31, serviceNo: "SE000002" }, { id: 30, serviceNo: "SE000001" }]);
    repo.listEntries.mockResolvedValue([line(1, 31), line(2, 31, "CANCELLED", "50.00"), line(3, 30), line(4, null)]);
    const data = await ipServiceService.forAdmission(clerk, 70);
    expect(data.batches.map((b) => [b.serviceNo, b.lines.length, b.totals.net])).toEqual([["SE000002", 2, "100.00"], ["SE000001", 1, "100.00"]]);
    expect(data.earlierLines.map((l) => l.id)).toEqual([4]);
    expect(data.consultantDoctorId).toBe(7);
    expect(data.rights).toMatchObject({ print: true, discount: true });
  });
});

describe("slip", () => {
  it("returns the entry with its lines, the patient and the totals, and audits the print", async () => {
    repo.getBatch.mockResolvedValue({ id: 31, campusId: 1, admissionId: 70, serviceNo: "SE000001" });
    repo.listEntriesOfBatch.mockResolvedValue([{ id: 21, status: "ACTIVE", amount: "600.00", discountAmount: "0.00", netAmount: "600.00" }, { id: 22, status: "CANCELLED", amount: "150.00", discountAmount: "0.00", netAmount: "150.00" }]);
    repo.getPatientForSlip.mockResolvedValue({ ipNo: "IP000001" });
    const slip = await ipServiceService.slip(clerk, "31");
    expect(slip.totals).toEqual({ gross: "600.00", discount: "0.00", net: "600.00" });
    expect(slip.patient).toEqual({ ipNo: "IP000001" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_SERVICE_SLIP_PRINTED", entityId: 31 }));
  });

  it("does not find another campus's entry or a bad id", async () => {
    repo.getBatch.mockResolvedValue({ id: 31, campusId: 2, admissionId: 70 });
    await expect(ipServiceService.slip(clerk, 31)).rejects.toMatchObject({ status: 404 });
    await expect(ipServiceService.slip(clerk, "abc")).rejects.toMatchObject({ status: 404 });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });
});

describe("ipServiceService.enterBatch replacing an entry (Edit)", () => {
  const old = (extra = {}) => ({ id: 21, status: "ACTIVE", procedureId: 4, orderId: null, discountAmount: "0.00", ...extra });
  beforeEach(() => {
    doctors.listDoctors.mockResolvedValue([]);
    repo.listDepartments.mockResolvedValue([]);
    repo.getBatch.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, serviceNo: "SE000000" });
    repo.listEntriesOfBatch.mockResolvedValue([old()]);
    repo.getEntryForUpdate.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, orderId: null, procedureCode: "PHYSIO", netAmount: "600.00" });
    repo.cancelEntry.mockResolvedValue(true);
    repo.isVisitProcedure.mockResolvedValue(false);
    repo.insertEntry.mockResolvedValue(51);
  });
  const replace = { batchId: 30, reason: "Wrong quantity" };

  it("cancels the old lines with the reason and saves the new ones", async () => {
    await ipServiceService.enterBatch(clerk, 70, batch([row()], { replace }));
    expect(repo.cancelEntry).toHaveBeenCalledWith(21, { userId: clerk.id, reason: "Wrong quantity" }, TX);
    expect(repo.insertBatch).toHaveBeenCalled();
  });

  it("will not drop a discount for a user without the discount right", async () => {
    repo.listEntriesOfBatch.mockResolvedValue([old({ discountAmount: "50.00" })]);
    await expect(ipServiceService.enterBatch(noDiscount, 70, batch([row()], { replace }))).rejects.toMatchObject({ status: 403 });
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses to replace a doctor visit", async () => {
    repo.isVisitProcedure.mockResolvedValue(true);
    await expect(ipServiceService.enterBatch(clerk, 70, batch([row()], { replace }))).rejects.toThrow(/Visit entry/);
    expect(repo.cancelEntry).not.toHaveBeenCalled();
  });
});
