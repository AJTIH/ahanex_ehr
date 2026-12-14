import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { todayInClinic } from "../../consultation-fee/rules/fee-rules.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-service/repositories/ipServiceRepository", () => ({ findStandingByNumber: vi.fn(), getAdmissionCard: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn() }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ getItem: vi.fn(), listItems: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({ listStockedBatches: vi.fn() }));
vi.mock("@/features/inventory/services/stockService", () => ({ stockService: { lockBatches: vi.fn(), issueToAdmission: vi.fn(), returnFromAdmission: vi.fn() } }));
vi.mock("@/features/store-map/services/storeMapService", () => ({ storeMapService: { resolveDepartment: vi.fn() } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ listRows: vi.fn(async () => []) }));
vi.mock("@/features/ip-medicine/repositories/ipMedicineRepository", () => ({
  insertOrder: vi.fn(),
  listOrders: vi.fn(),
  getOrderForUpdate: vi.fn(),
  issuedNet: vi.fn(),
  stopOrder: vi.fn(),
  listOrdersToIssue: vi.fn(),
  insertDose: vi.fn(),
  listDoses: vi.fn(),
  getDoseForUpdate: vi.fn(),
  recordDose: vi.fn(),
  cancelPendingDoses: vi.fn(),
  listDueDoses: vi.fn(),
  insertIssue: vi.fn(),
  listIssues: vi.fn(),
  listReturns: vi.fn(),
  getIssueForUpdate: vi.fn(),
  insertReturn: vi.fn(),
  getAdmissionForMedicine: vi.fn(),
  listStandingWithMedicine: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const masters = await import("@/features/inventory/repositories/masterRepository");
const stockRepo = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { storeMapService } = await import("@/features/store-map/services/storeMapService");
const { errors } = await import("@/lib/errors");
const repo = await import("@/features/ip-medicine/repositories/ipMedicineRepository");
const { auditService } = await import("@/services/auditService");
const { ipMedicineService } = await import("@/features/ip-medicine/services/ipMedicineService");

const ALL = ["IP.MEDICINE.ACCESS", "IP.MEDICINE.VIEW", "IP.MEDORDER.ADD", "IP.MAR.ADD", "IP.MEDISSUE.ADD"];
const manager = makeActor({ id: 95, permissions: ALL });
const today = todayInClinic();

const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", ...extra });
const item = { id: 4, campusId: 1, code: "PARA", name: "Paracetamol", unit: "TAB", isActive: true };
const order = (extra = {}) => ({ admissionId: 70, itemId: 4, dose: "500 mg", route: "ORAL", frequency: "1-0-1", timesPerDay: "2", unitsPerDose: "1", durationDays: "3", startDate: today, timing: "AFTER", instructions: "", ...extra });
const IP_STORE = 6; // the store mapped to IP medicines (store map default)
const batch = (extra = {}) => ({ id: 9, campusId: 1, itemId: 4, batchNo: "B1", expiryDate: "2999-01-01", qtyOnHand: 100, mrp: "2.00", unit: "TAB", itemName: "Paracetamol", departmentId: IP_STORE, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForMedicine.mockResolvedValue(admission());
  masters.getItem.mockResolvedValue(item);
  doctors.findByUserId.mockResolvedValue(7);
  repo.insertOrder.mockResolvedValue(30);
  repo.insertDose.mockResolvedValue(true);
  stockRepo.listStockedBatches.mockResolvedValue([batch()]);
  stockService.lockBatches.mockResolvedValue(new Map([[9, batch()]]));
  storeMapService.resolveDepartment.mockResolvedValue(IP_STORE);
  repo.insertIssue.mockResolvedValue(50);
});

authorizationCases({ name: "ipMedicineService.order", right: "IP.MEDORDER.ADD", call: (a) => ipMedicineService.order(a, order()), untouched: () => expect(repo.insertOrder).not.toHaveBeenCalled() });
authorizationCases({ name: "ipMedicineService.administer", right: "IP.MAR.ADD", call: (a) => { repo.getDoseForUpdate.mockResolvedValue({ id: 1, campusId: 1, admissionId: 70, orderId: 30, status: "PENDING" }); repo.getOrderForUpdate.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: 6, timesPerDay: 2 }); repo.recordDose.mockResolvedValue(true); return ipMedicineService.administer(a, 1, { status: "GIVEN" }); }, untouched: () => expect(repo.recordDose).not.toHaveBeenCalled() });
authorizationCases({ name: "ipMedicineService.issue", right: "IP.MEDISSUE.ADD", call: (a) => { repo.getOrderForUpdate.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: 6, timesPerDay: 2 }); repo.issuedNet.mockResolvedValue(0); return ipMedicineService.issue(a, { admissionId: 70, orderId: 30, quantity: 6 }); }, untouched: () => expect(repo.insertIssue).not.toHaveBeenCalled() });
authorizationCases({ name: "ipMedicineService.returnIssue", right: "IP.MEDISSUE.ADD", call: (a) => { repo.getIssueForUpdate.mockResolvedValue({ id: 50, campusId: 1, admissionId: 70, batchId: 9, itemCode: "PARA", quantity: 6, returnedQty: 2 }); return ipMedicineService.returnIssue(a, 50, { quantity: 1, reason: "Order stopped" }); }, untouched: () => expect(repo.insertReturn).not.toHaveBeenCalled() });

describe("order", () => {
  it("saves the order with the course worked out and schedules the doses, in one transaction", async () => {
    const result = await ipMedicineService.order(manager, order({ startDate: "2999-01-01" }));
    expect(result).toEqual({ id: 30, doses: 6 });
    expect(repo.insertOrder).toHaveBeenCalledWith(expect.objectContaining({ itemId: 4, timesPerDay: 2, durationDays: 3, endDate: "2999-01-03", estimatedQty: 6, doctorId: 7, orderedBy: manager.id }), TX);
    expect(repo.insertDose).toHaveBeenCalledTimes(6);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_MEDICINE_ORDERED", entityId: 30 }), TX);
  });
  it("an as-needed order has no scheduled doses", async () => {
    await ipMedicineService.order(manager, order({ timesPerDay: "", startDate: "2999-01-01" }));
    expect(repo.insertDose).not.toHaveBeenCalled();
    expect(repo.insertOrder).toHaveBeenCalledWith(expect.objectContaining({ timesPerDay: null, estimatedQty: null }), TX);
  });
  it("refuses a past start, an admission that does not stand and an inactive medicine", async () => {
    await expect(ipMedicineService.order(manager, order({ startDate: "2000-01-01" }))).rejects.toThrow(/past/);
    repo.getAdmissionForMedicine.mockResolvedValue(admission({ status: "CANCELLED" }));
    await expect(ipMedicineService.order(manager, order())).rejects.toThrow(/stands/);
    repo.getAdmissionForMedicine.mockResolvedValue(admission());
    masters.getItem.mockResolvedValue({ ...item, isActive: false });
    await expect(ipMedicineService.order(manager, order())).rejects.toThrow(/no longer in use/);
    expect(repo.insertOrder).not.toHaveBeenCalled();
  });
});

describe("the chart", () => {
  it("stopping an order cancels the doses that were not given", async () => {
    repo.getOrderForUpdate.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: 6, timesPerDay: 2 });
    repo.stopOrder.mockResolvedValue(true);
    repo.cancelPendingDoses.mockResolvedValue(4);
    await ipMedicineService.stop(manager, 30, { reason: "Allergy" });
    expect(repo.cancelPendingDoses).toHaveBeenCalledWith(30, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_MEDICINE_STOPPED", newValues: expect.objectContaining({ dosesCancelled: 4 }) }), TX);
  });
  it("a dose is recorded once, and not given needs the reason", async () => {
    repo.getDoseForUpdate.mockResolvedValue({ id: 1, campusId: 1, admissionId: 70, orderId: 30, status: "PENDING" });
    repo.getOrderForUpdate.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: 6, timesPerDay: 2 });
    repo.recordDose.mockResolvedValue(true);
    await ipMedicineService.administer(manager, 1, { status: "GIVEN", givenDose: "500 mg", actualDate: "", actualTime: "" });
    expect(repo.recordDose).toHaveBeenCalledWith(1, expect.objectContaining({ status: "GIVEN", givenDose: "500 mg", userId: manager.id }), TX);
    await expect(ipMedicineService.administer(manager, 1, { status: "REFUSED", remarks: "" })).rejects.toThrow();
    repo.recordDose.mockResolvedValue(false);
    await expect(ipMedicineService.administer(manager, 1, { status: "GIVEN" })).rejects.toMatchObject({ status: 409 });
  });
  it("an as-needed dose only for an as-needed order", async () => {
    repo.getOrderForUpdate.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: 6, timesPerDay: 2 });
    await expect(ipMedicineService.giveAsNeeded(manager, 30, { givenDose: "500 mg" })).rejects.toThrow(/as-needed/);
    repo.getOrderForUpdate.mockResolvedValue({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: null, timesPerDay: null });
    await ipMedicineService.giveAsNeeded(manager, 30, { givenDose: "500 mg" });
    expect(repo.insertDose).toHaveBeenCalledWith(expect.objectContaining({ orderId: 30, status: "GIVEN", asNeeded: true, administeredBy: manager.id }), TX);
  });
});

describe("issue and return", () => {
  const stored = (extra = {}) => ({ id: 30, campusId: 1, admissionId: 70, itemId: 4, status: "ACTIVE", estimatedQty: 6, timesPerDay: 2, ...extra });

  it("takes the stock down batch by batch, with an issue row each, in one transaction", async () => {
    repo.getOrderForUpdate.mockResolvedValue(stored());
    repo.issuedNet.mockResolvedValue(0);
    await ipMedicineService.issue(manager, { admissionId: 70, orderId: 30, quantity: 6 });
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(TX, manager, "IP_MEDICINES", null);
    expect(stockRepo.listStockedBatches).toHaveBeenCalledWith(1, { departmentId: IP_STORE }, TX);
    expect(stockService.lockBatches).toHaveBeenCalledWith(TX, manager, [9], IP_STORE);
    expect(repo.insertIssue).toHaveBeenCalledWith(expect.objectContaining({ departmentId: IP_STORE, orderId: 30, kind: "ORDER", batchId: 9, quantity: 6, rate: "2.00", issuedBy: manager.id }), TX);
    expect(stockService.issueToAdmission).toHaveBeenCalledWith(TX, manager, { batch: batch(), quantity: 6, issueId: 50, ipNo: "IP000001" });
  });
  it("issues from a requested store when it is mapped to IP medicines", async () => {
    storeMapService.resolveDepartment.mockResolvedValue(8);
    stockService.lockBatches.mockResolvedValue(new Map([[9, batch({ departmentId: 8 })]]));
    await ipMedicineService.issue(manager, { admissionId: 70, itemId: 4, quantity: 2, departmentId: "8" });
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(TX, manager, "IP_MEDICINES", 8);
    expect(stockRepo.listStockedBatches).toHaveBeenCalledWith(1, { departmentId: 8 }, TX);
    expect(stockService.lockBatches).toHaveBeenCalledWith(TX, manager, [9], 8);
    expect(repo.insertIssue).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 8 }), TX);
  });
  it("refuses with 409 and writes nothing when no store is mapped to IP medicines", async () => {
    storeMapService.resolveDepartment.mockRejectedValue(errors.conflict("No store is mapped to IP medicines."));
    await expect(ipMedicineService.issue(manager, { admissionId: 70, itemId: 4, quantity: 2 })).rejects.toMatchObject({ status: 409 });
    expect(stockRepo.listStockedBatches).not.toHaveBeenCalled();
    expect(stockService.lockBatches).not.toHaveBeenCalled();
    expect(repo.insertIssue).not.toHaveBeenCalled();
    expect(stockService.issueToAdmission).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
  it("will not issue more than the course needs, and not for a stopped order", async () => {
    repo.getOrderForUpdate.mockResolvedValue(stored());
    repo.issuedNet.mockResolvedValue(4);
    await expect(ipMedicineService.issue(manager, { admissionId: 70, orderId: 30, quantity: 3 })).rejects.toThrow(/2 more at most/);
    repo.getOrderForUpdate.mockResolvedValue(stored({ status: "STOPPED" }));
    await expect(ipMedicineService.issue(manager, { admissionId: 70, orderId: 30, quantity: 1 })).rejects.toThrow(/stopped/);
    expect(repo.insertIssue).not.toHaveBeenCalled();
  });
  it("a medicine is billed directly with no order and no reason needed, and says so in the audit", async () => {
    await ipMedicineService.issue(manager, { admissionId: 70, itemId: 4, quantity: 2 });
    expect(repo.insertIssue).toHaveBeenCalledWith(expect.objectContaining({ orderId: null, kind: "EMERGENCY" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_MEDICINE_ISSUED" }), TX);
  });
  it("refuses when the stock is short, and skips an expired batch", async () => {
    stockRepo.listStockedBatches.mockResolvedValue([batch({ qtyOnHand: 3 }), batch({ id: 10, expiryDate: "2000-01-01", qtyOnHand: 500 })]);
    await expect(ipMedicineService.issue(manager, { admissionId: 70, itemId: 4, quantity: 10, remarks: "Seizure" })).rejects.toThrow(/only 3/);
    expect(stockService.issueToAdmission).not.toHaveBeenCalled();
  });
  it("a return goes back into the same batch of the store it was issued from (not a re-resolved default) and is limited to what was kept", async () => {
    repo.getIssueForUpdate.mockResolvedValue({ id: 50, campusId: 1, departmentId: 8, admissionId: 70, batchId: 9, itemCode: "PARA", quantity: 6, returnedQty: 2 });
    await ipMedicineService.returnIssue(manager, 50, { quantity: 3, reason: "Order stopped" });
    expect(repo.insertReturn).toHaveBeenCalledWith(expect.objectContaining({ issueId: 50, quantity: 3, returnedBy: manager.id }), TX);
    expect(stockService.returnFromAdmission).toHaveBeenCalledWith(TX, manager, { batchId: 9, departmentId: 8, quantity: 3, issueId: 50, ipNo: "IP000001" });
    expect(storeMapService.resolveDepartment).not.toHaveBeenCalled();
    await expect(ipMedicineService.returnIssue(manager, 50, { quantity: 5, reason: "Order stopped" })).rejects.toThrow(/Only 4/);
  });
});

describe("pharmacyBill", () => {
  it("totals what was billed and returned, and charges the difference", async () => {
    (await import("@/features/inventory/repositories/masterRepository")).listItems.mockResolvedValue([]);
    repo.listIssues.mockResolvedValue([{ id: 1, quantity: 10, rate: "2.50" }]);
    repo.listReturns.mockResolvedValue([{ id: 2, quantity: 4, rate: "2.50" }]);
    await expect(ipMedicineService.pharmacyBill(manager, 70)).resolves.toMatchObject({ totals: { billed: "25.00", returned: "10.00", net: "15.00" } });
  });
});
