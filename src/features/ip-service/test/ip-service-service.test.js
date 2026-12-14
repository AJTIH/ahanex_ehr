import { beforeEach, describe, expect, it, vi } from "vitest";
import { grantAlso, TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/consultation-fee/services/feeService", () => ({ feeService: { quote: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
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
const { auditService } = await import("@/services/auditService");
const { ipServiceService } = await import("@/features/ip-service/services/ipServiceService");

const ALL = ["IP.SERVICE.ACCESS", "IP.SERVICE.VIEW", "IP.SERVICE.ADD", "IP.SERVICE.EDIT", "IP.SERVICE.CANCEL.ADD", "IP.SERVICE.ORDER.ADD"];
const manager = makeActor({ id: 90, permissions: ALL });

const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: "2020-01-01T00:00:00.000Z", ...extra });
const physio = { id: 4, code: "PHYSIO", name: "Physiotherapy", groupName: "Physiotherapy", categoryName: "Sessions", rate: "300.00", minAmount: "200.00", maxAmount: "400.00", isActive: true };
const entry = (extra = {}) => ({ admissionId: 70, orderId: "", procedureId: 4, quantity: 2, rate: "300", departmentId: "", doctorId: "", performedBy: "Nurse Mary", remarks: "", performedDate: "", performedTime: "", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForService.mockResolvedValue(admission());
  procedures.getProceduresForBill.mockResolvedValue([physio]);
  procedures.listProcedures.mockResolvedValue([physio]);
  repo.insertOrder.mockResolvedValue(11);
  repo.insertEntry.mockResolvedValue(21);
  repo.moveOrder.mockResolvedValue(true);
  doctors.findByUserId.mockResolvedValue(7);
  doctors.listDoctors.mockResolvedValue([{ id: 7, fullName: "Dr. Rao" }]);
  repo.listDepartments.mockResolvedValue([{ id: 5, name: "General Medicine" }]);
  repo.listBatches.mockResolvedValue([]);
});

authorizationCases({ name: "ipServiceService.order", right: "IP.SERVICE.ORDER.ADD", call: (a) => ipServiceService.order(a, { admissionId: 70, procedureId: 4, quantity: 1 }), untouched: () => expect(repo.insertOrder).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.perform", right: "IP.SERVICE.ADD", call: (a) => ipServiceService.perform(a, entry()), untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.cancelEntry", right: "IP.SERVICE.CANCEL.ADD", call: (a) => { repo.getEntryForUpdate.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, orderId: 11, status: "ACTIVE", amount: "600.00", netAmount: "600.00", discountAmount: "0.00", procedureCode: "PHYSIO" }); repo.cancelEntry.mockResolvedValue(true); return ipServiceService.cancelEntry(a, 21, { reason: "Wrong patient" }); }, untouched: () => expect(repo.cancelEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.discount", right: "IP.SERVICE.EDIT", call: (a) => { repo.getEntryForUpdate.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, orderId: 11, status: "ACTIVE", amount: "600.00", netAmount: "600.00", discountAmount: "0.00", procedureCode: "PHYSIO" }); repo.setDiscount.mockResolvedValue(true); return ipServiceService.discount(a, 21, { type: "PERCENT", value: "10", reason: "Staff" }); }, untouched: () => expect(repo.setDiscount).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.byNumber", right: "IP.SERVICE.VIEW", call: (a) => ipServiceService.byNumber(a, "IP000001"), untouched: () => expect(repo.findStandingByNumber).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.entries", right: "IP.SERVICE.VIEW", call: (a) => { repo.countEntryBatches.mockResolvedValue(0); repo.listEntryBatches.mockResolvedValue([]); return ipServiceService.entries(a, {}); }, untouched: () => expect(repo.listEntryBatches).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.searchAdmissions", right: "IP.SERVICE.VIEW", call: (a) => ipServiceService.searchAdmissions(a, "x"), untouched: () => expect(repo.searchStanding).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.entryForEdit", right: "IP.SERVICE.CANCEL.ADD", call: (a) => { repo.getBatch.mockResolvedValue({ id: 31, campusId: 1, admissionId: 70, serviceNo: "SE000001" }); repo.listBatches.mockResolvedValue([{ id: 31, serviceNo: "SE000001" }]); repo.listOrders.mockResolvedValue([]); repo.listEntries.mockResolvedValue([{ id: 21, batchId: 31, status: "ACTIVE", amount: "600.00", discountAmount: "0.00", netAmount: "600.00", performedAt: "2026-12-01 10:00:00.000" }]); return ipServiceService.entryForEdit(grantAlso(a, ["IP.SERVICE.ADD", "IP.SERVICE.VIEW"]), 31); }, untouched: () => expect(repo.getBatch).not.toHaveBeenCalled() });
authorizationCases({ name: "ipServiceService.cancelBatch", right: "IP.SERVICE.CANCEL.ADD", call: (a) => { repo.getBatch.mockResolvedValue({ id: 31, campusId: 1, admissionId: 70, serviceNo: "SE000001" }); repo.listEntriesOfBatch.mockResolvedValue([{ id: 21, status: "ACTIVE", procedureId: 4 }]); repo.getEntryForUpdate.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, orderId: null, procedureCode: "PHYSIO", netAmount: "600.00" }); repo.cancelEntry.mockResolvedValue(true); return ipServiceService.cancelBatch(a, 31, { reason: "Wrong patient" }); }, untouched: () => expect(repo.cancelEntry).not.toHaveBeenCalled() });

describe("byNumber", () => {
  it("finds the standing admission by the number typed (trimmed, upper-cased) and returns its service data", async () => {
    repo.findStandingByNumber.mockResolvedValue({ id: 70, ipNo: "IP000001", patientName: "Asha", uhid: "U1" });
    repo.listOrders.mockResolvedValue([]);
    repo.listEntries.mockResolvedValue([]);
    const result = await ipServiceService.byNumber(manager, "  ip000001 ");
    expect(repo.findStandingByNumber).toHaveBeenCalledWith(1, "IP000001");
    expect(result).toMatchObject({ found: true, patient: { name: "Asha", ipNo: "IP000001", uhid: "U1" }, data: { admission: { id: 70 } } });
  });

  it("says not found for a blank number or a number no admitted patient has, without opening anything", async () => {
    expect(await ipServiceService.byNumber(manager, "   ")).toEqual({ found: false });
    expect(repo.findStandingByNumber).not.toHaveBeenCalled();
    repo.findStandingByNumber.mockResolvedValue(null);
    expect(await ipServiceService.byNumber(manager, "NOPE")).toEqual({ found: false });
    expect(repo.listEntries).not.toHaveBeenCalled();
  });
});


describe("order", () => {
  it("records the order with the doctor the login is linked to, and audits", async () => {
    expect(await ipServiceService.order(manager, { admissionId: 70, procedureId: 4, quantity: "2", remarks: "Twice daily" })).toEqual({ id: 11 });
    expect(repo.insertOrder).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, procedureId: 4, quantity: 2, doctorId: 7, orderedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_SERVICE_ORDERED", entityId: 11 }), TX);
  });
  it("refuses an admission that does not stand, an inactive service and a bad quantity", async () => {
    repo.getAdmissionForService.mockResolvedValue(admission({ status: "CANCELLED" }));
    await expect(ipServiceService.order(manager, { admissionId: 70, procedureId: 4, quantity: 1 })).rejects.toThrow(/stands/);
    repo.getAdmissionForService.mockResolvedValue(admission());
    procedures.getProceduresForBill.mockResolvedValue([{ ...physio, isActive: false }]);
    await expect(ipServiceService.order(manager, { admissionId: 70, procedureId: 4, quantity: 1 })).rejects.toThrow(/no longer in use/);
    await expect(ipServiceService.order(manager, { admissionId: 70, procedureId: 4, quantity: 0 })).rejects.toThrow();
  });
});

describe("perform", () => {
  it("still writes a line with no service entry number and no discount (review focus 6)", async () => {
    await ipServiceService.perform(manager, entry());
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ batchId: null, discountAmount: "0.00", netAmount: "600.00" }), TX);
    expect(repo.insertBatch).not.toHaveBeenCalled();
  });

  it("posts a direct service: the item as named today, amount = quantity x rate, audited", async () => {
    expect(await ipServiceService.perform(manager, entry())).toEqual({ id: 21, amount: "600.00" });
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, orderId: null, procedureCode: "PHYSIO", groupName: "Physiotherapy", quantity: 2, rate: "300.00", amount: "600.00", performedBy: "Nurse Mary", createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_SERVICE_ENTERED", entityId: 21 }), TX);
  });

  it("accepts a department and a doctor of this campus and refuses any other", async () => {
    await ipServiceService.perform(manager, entry({ departmentId: "5", doctorId: "7" }));
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 5, doctorId: 7 }), TX);
    vi.clearAllMocks();
    repo.getAdmissionForService.mockResolvedValue(admission());
    procedures.getProceduresForBill.mockResolvedValue([physio]);
  procedures.listProcedures.mockResolvedValue([physio]);
    doctors.listDoctors.mockResolvedValue([{ id: 7, fullName: "Dr. Rao" }]);
    repo.listDepartments.mockResolvedValue([{ id: 5, name: "General Medicine" }]);
    await expect(ipServiceService.perform(manager, entry({ departmentId: "99" }))).rejects.toThrow(/department of this campus/);
    await expect(ipServiceService.perform(manager, entry({ doctorId: "99" }))).rejects.toThrow(/doctor of this campus/);
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });

  it("keeps the rate between the service's lowest and highest", async () => {
    await expect(ipServiceService.perform(manager, entry({ rate: "450" }))).rejects.toThrow(/between/);
    await expect(ipServiceService.perform(manager, entry({ rate: "199.99" }))).rejects.toThrow(/between/);
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });

  it("fulfils an order of this admission and marks it performed", async () => {
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 70, procedureId: 4, quantity: 2, status: "ORDERED" });
    await ipServiceService.perform(manager, entry({ orderId: 11 }));
    expect(repo.moveOrder).toHaveBeenCalledWith(11, "ORDERED", "PERFORMED", {}, TX);
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ orderId: 11 }), TX);
  });

  it("refuses another admission's order, a different service, and an order handled meanwhile", async () => {
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 99, procedureId: 4, quantity: 2, status: "ORDERED" });
    await expect(ipServiceService.perform(manager, entry({ orderId: 11 }))).rejects.toThrow(/not this admission/);
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 70, procedureId: 8, quantity: 2, status: "ORDERED" });
    await expect(ipServiceService.perform(manager, entry({ orderId: 11 }))).rejects.toThrow(/does not match/);
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 70, procedureId: 4, quantity: 2, status: "ORDERED" });
    repo.moveOrder.mockResolvedValue(false);
    await expect(ipServiceService.perform(manager, entry({ orderId: 11 }))).rejects.toMatchObject({ status: 409 });
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses a time before the admission or in the future", async () => {
    await expect(ipServiceService.perform(manager, entry({ performedDate: "2019-12-31", performedTime: "10:00" }))).rejects.toThrow(/before the admission/);
    await expect(ipServiceService.perform(manager, entry({ performedDate: "2999-01-01", performedTime: "10:00" }))).rejects.toThrow(/future/);
  });
});

describe("cancel and discount", () => {
  const stored = (extra = {}) => ({ id: 21, campusId: 1, admissionId: 70, orderId: 11, status: "ACTIVE", amount: "600.00", netAmount: "600.00", discountAmount: "0.00", procedureCode: "PHYSIO", ...extra });

  it("cancelling a line reopens the order it fulfilled", async () => {
    repo.getEntryForUpdate.mockResolvedValue(stored());
    repo.cancelEntry.mockResolvedValue(true);
    await ipServiceService.cancelEntry(manager, 21, { reason: "Wrong patient" });
    expect(repo.cancelEntry).toHaveBeenCalledWith(21, { userId: manager.id, reason: "Wrong patient" }, TX);
    expect(repo.moveOrder).toHaveBeenCalledWith(11, "PERFORMED", "ORDERED", {}, TX);
  });

  it("gives a discount with its reason, and refuses one above the amount or on a cancelled line", async () => {
    repo.getEntryForUpdate.mockResolvedValue(stored());
    repo.setDiscount.mockResolvedValue(true);
    await ipServiceService.discount(manager, 21, { type: "PERCENT", value: "10", reason: "Staff" });
    expect(repo.setDiscount).toHaveBeenCalledWith(21, { discountAmount: "60.00", reason: "Staff", netAmount: "540.00" }, TX);
    await expect(ipServiceService.discount(manager, 21, { type: "AMOUNT", value: "700", reason: "Staff" })).rejects.toThrow(/more than the amount/);
    repo.getEntryForUpdate.mockResolvedValue(stored({ status: "CANCELLED" }));
    await expect(ipServiceService.discount(manager, 21, { type: "PERCENT", value: "10", reason: "Staff" })).rejects.toThrow(/cancelled/);
  });

  it("only an order that is still waiting can be cancelled", async () => {
    repo.getOrderForUpdate.mockResolvedValue({ id: 11, campusId: 1, admissionId: 70, status: "PERFORMED" });
    repo.moveOrder.mockResolvedValue(false);
    await expect(ipServiceService.cancelOrder(manager, 11, { reason: "Not needed" })).rejects.toThrow(/still waiting/);

  });
});
