import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, grantAlso, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/mysql", () => ({ db: { pool: true } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({ listStockedBatches: vi.fn() }));
vi.mock("@/features/inventory/services/stockService", () => ({ stockService: { lockBatches: vi.fn(), sell: vi.fn(), restore: vi.fn() } }));
vi.mock("@/features/store-map/services/storeMapService", () => ({ storeMapService: { resolveDepartment: vi.fn() } }));
vi.mock("@/features/pharmacy/repositories/pharmacyRepository", () => ({
  insertSale: vi.fn(),
  insertLine: vi.fn(),
  listLines: vi.fn(),
  lockSale: vi.fn(),
  getSale: vi.fn(),
  insertPayment: vi.fn(),
  insertRefund: vi.fn(),
  markCancelled: vi.fn(),
  listSalesOn: vi.fn(),
  searchSales: vi.fn(),
  searchCollections: vi.fn(),
  getConsultationForDispense: vi.fn(),
  listPrescriptionsToDispense: vi.fn(),
  listPendingPrescriptions: vi.fn(),
  lockPrescriptionsForDispense: vi.fn(),
  getSaleDetail: vi.fn(),
}));

vi.mock("@/features/pharmacy/repositories/pharmacySaleReturnRepository", () => ({ countReturnsForSale: vi.fn(), sumReturnsCreditedForSale: vi.fn() }));

const numbering = await import("@/features/numbering-series/services/numberingService");
const patients = await import("@/features/patient/repositories/patientRepository");
const stockRepo = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { storeMapService } = await import("@/features/store-map/services/storeMapService");
const { errors } = await import("@/lib/errors");
const repo = await import("@/features/pharmacy/repositories/pharmacyRepository");
const returnRepo = await import("@/features/pharmacy/repositories/pharmacySaleReturnRepository");
const { auditService } = await import("@/services/auditService");
const { pharmacyService } = await import("@/features/pharmacy/services/pharmacyService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const ALL = ["PHARM.ACCESS", "PHARM.VIEW", "PHARM.ADD", "PHARM.DISCOUNT.ADD", "PHARM.PAYMENT.ADD", "PHARM.CANCEL.ADD", "PHARM.REFUND.ADD", "PHARM.PENDING.VIEW"];
const manager = makeActor({ permissions: ALL });
const counter = makeActor({ permissions: ["PHARM.ACCESS", "PHARM.ADD"] });

const PHARMACY_STORE = 3; // the store mapped to the pharmacy (store map default)
const OLD_STORE = 2; // the store a saved sale drew from
const batch = (extra = {}) => ({ id: 9, campusId: 1, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol 500 mg", unit: "TAB", batchNo: "B1", expiryDate: addDays(today, 200), unitCost: "2.50", mrp: "4.00", departmentId: PHARMACY_STORE, qtyOnHand: 100, ...extra });
const sale = (lines, extra = {}) => ({ lines, customerName: "Walk-in customer", customerMobile: "9876543210", ...extra }); // a counter sale needs a name and a mobile number
const standing = (extra = {}) => ({ id: 70, campusId: 1, departmentId: OLD_STORE, saleNo: "PS0000007", totalAmount: "40.00", status: "ACTIVE", creditNoteNo: null, paidAmount: "0.00", refundedAmount: "0.00", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listPendingPrescriptions.mockResolvedValue([]);
  returnRepo.countReturnsForSale.mockResolvedValue(0);
  returnRepo.sumReturnsCreditedForSale.mockResolvedValue("0.00");
  stockService.lockBatches.mockResolvedValue(new Map([[9, batch()]]));
  stockService.sell.mockResolvedValue(90);
  storeMapService.resolveDepartment.mockResolvedValue(PHARMACY_STORE);
  numbering.numberingService.issue.mockImplementation(async (_c, { documentType }) => ({ number: 1, formatted: { PHARMACY_SALE: "PS0000007", PAYMENT: "RC0000003", REFUND: "RF0000002" }[documentType] }));
  repo.insertSale.mockResolvedValue(70);
  repo.insertPayment.mockResolvedValue(31);
  repo.insertRefund.mockResolvedValue(41);
  repo.markCancelled.mockResolvedValue(true);
  repo.getSale.mockResolvedValue(standing());
  repo.lockPrescriptionsForDispense.mockResolvedValue([]);
  patients.getPatientById.mockResolvedValue({ id: 5, campusId: 1, isActive: true, uhid: "UH0000005" });
  repo.getConsultationForDispense.mockResolvedValue({ id: 30, campusId: 1, patientId: 5, status: "COMPLETED" });
});

authorizationCases({ name: "pharmacyService.create", right: "PHARM.ADD", call: (a) => pharmacyService.create(a, sale([{ batchId: 9, quantity: 10 }])), untouched: () => expect(repo.insertSale).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacyService.formOptions", right: "PHARM.ADD", call: (a) => { stockRepo.listStockedBatches.mockResolvedValue([]); return pharmacyService.formOptions(a); }, untouched: () => expect(stockRepo.listStockedBatches).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacyService.prescriptions", right: "PHARM.ADD", call: (a) => { repo.listPrescriptionsToDispense.mockResolvedValue([]); return pharmacyService.prescriptions(a, 5); }, untouched: () => expect(repo.listPrescriptionsToDispense).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacyService.listToday", right: "PHARM.VIEW", call: (a) => { repo.listSalesOn.mockResolvedValue([]); return pharmacyService.listToday(a); }, untouched: () => expect(repo.listSalesOn).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacyService.addPayments", right: "PHARM.PAYMENT.ADD", call: (a) => pharmacyService.addPayments(a, 70, { payments: [{ mode: "CASH", amount: "10" }] }), untouched: () => expect(repo.insertPayment).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacyService.cancel", right: "PHARM.CANCEL.ADD", call: (a) => { repo.listLines.mockResolvedValue([]); return pharmacyService.cancel(a, 70, { reason: "Wrong medicine" }); }, untouched: () => expect(repo.markCancelled).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacyService.refund", right: "PHARM.REFUND.ADD", call: (a) => { repo.getSale.mockResolvedValue(standing({ status: "CANCELLED", creditNoteNo: "CN0000001", paidAmount: "40.00" })); return pharmacyService.refund(a, 70, { mode: "CASH", amount: "10" }); }, untouched: () => expect(repo.insertRefund).not.toHaveBeenCalled() });

describe("formOptions", () => {
  it("lists the medicines with unexpired stock, batch by batch, and leaves expired batches out", async () => {
    stockRepo.listStockedBatches.mockResolvedValue([batch(), batch({ id: 10, batchNo: "OLD", expiryDate: addDays(today, -1) }), batch({ id: 11, batchNo: "SOON", expiryDate: addDays(today, 10) })]);
    const o = await pharmacyService.formOptions(manager);
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(undefined, manager, "PHARMACY");
    expect(stockRepo.listStockedBatches).toHaveBeenCalledWith(1, { departmentId: PHARMACY_STORE });
    expect(o.items).toHaveLength(1);
    expect(o.items[0].batches.map((b) => [b.batchNo, b.nearExpiry, b.mrp])).toEqual([["B1", false, "4.00"], ["SOON", true, "4.00"]]);
    expect(o).toMatchObject({ canDiscount: true, canTakePayments: true });
    expect(await pharmacyService.formOptions(counter)).toMatchObject({ canDiscount: false, canTakePayments: false });
  });
});

describe("create: a counter sale", () => {
  it("prices from the batch MRP, saves the sale and its lines, takes the stock out and audits, all in one transaction", async () => {
    const r = await pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }]));
    expect(r).toMatchObject({ id: 70, saleNo: "PS0000007", totalAmount: "40.00", paidAmount: "0.00", balance: "40.00" });
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(TX, counter, "PHARMACY", null);
    expect(stockService.lockBatches).toHaveBeenCalledWith(TX, counter, [9], PHARMACY_STORE);
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ departmentId: PHARMACY_STORE, saleType: "COUNTER", patientId: null, grossAmount: "40.00", totalAmount: "40.00", createdBy: counter.id }), TX);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ saleId: 70, batchId: 9, itemName: "Paracetamol 500 mg", batchNo: "B1", quantity: 10, rate: "4.00", amount: "40.00", netAmount: "40.00" }), TX);
    expect(stockService.sell).toHaveBeenCalledWith(TX, counter, { batch: batch(), quantity: 10, saleId: 70, saleNo: "PS0000007" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PHARMACY_SALE_CREATED", entityId: 70 }), TX);
  });

  it("draws from a requested store when it is mapped to the pharmacy", async () => {
    storeMapService.resolveDepartment.mockResolvedValue(5);
    stockService.lockBatches.mockResolvedValue(new Map([[9, batch({ departmentId: 5 })]]));
    await pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }], { departmentId: "5" }));
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(TX, counter, "PHARMACY", 5);
    expect(stockService.lockBatches).toHaveBeenCalledWith(TX, counter, [9], 5);
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 5 }), TX);
    expect(stockService.sell).toHaveBeenCalledWith(TX, counter, { batch: batch({ departmentId: 5 }), quantity: 10, saleId: 70, saleNo: "PS0000007" });
  });

  it("refuses with 409 and writes nothing when no store is mapped to the pharmacy", async () => {
    storeMapService.resolveDepartment.mockRejectedValue(errors.conflict("No store is mapped to Pharmacy."));
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { payments: [{ mode: "CASH", amount: "10" }] }))).rejects.toMatchObject({ status: 409 });
    expect(stockService.lockBatches).not.toHaveBeenCalled();
    expect(numbering.numberingService.issue).not.toHaveBeenCalled();
    expect(repo.insertSale).not.toHaveBeenCalled();
    expect(repo.insertLine).not.toHaveBeenCalled();
    expect(stockService.sell).not.toHaveBeenCalled();
    expect(repo.insertPayment).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses with 409 before an edited sale is cancelled when no store is mapped", async () => {
    storeMapService.resolveDepartment.mockRejectedValue(errors.conflict("No store is mapped to Pharmacy."));
    repo.listLines.mockResolvedValue([{ batchId: 9, quantity: 5 }]);
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }))).rejects.toMatchObject({ status: 409 });
    expect(repo.markCancelled).not.toHaveBeenCalled();
    expect(stockService.restore).not.toHaveBeenCalled();
    expect(repo.insertSale).not.toHaveBeenCalled();
  });

  it("works out line and sale discounts on the server and needs the discount right", async () => {
    const input = sale([{ batchId: 9, quantity: 10, discount: { type: "PERCENT", value: "10" }, discountReason: "Staff" }], { discount: { type: "AMOUNT", value: "4" }, discountReason: "Offer" });
    await expect(pharmacyService.create(counter, input)).rejects.toMatchObject({ status: 403 });
    expect((await pharmacyService.create(manager, input)).totalAmount).toBe("32.00"); // 40 - 4 (10%) - 4
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PHARMACY_DISCOUNT_GIVEN" }), TX);
  });

  it("takes payments with receipt numbers, and refuses more than the total", async () => {
    const r = await pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { payments: [{ mode: "CASH", amount: "30" }] }));
    expect(r).toMatchObject({ paidAmount: "30.00", balance: "10.00" });
    expect(repo.insertPayment).toHaveBeenCalledWith(expect.objectContaining({ saleId: 70, receiptNo: "RC0000003", amount: "30.00" }), TX);
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { payments: [{ mode: "CASH", amount: "40.01" }] }))).rejects.toThrow(/more than the sale total/);
    await expect(pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }], { payments: [{ mode: "CASH", amount: "10" }] }))).rejects.toMatchObject({ status: 403 });
  });

  it("leaves stock to the stock service: when it refuses (expired or short), nothing is reported as saved", async () => {
    stockService.sell.mockRejectedValue(new Error("only 3 available"));
    await expect(pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }]))).rejects.toThrow(/only 3/);
  });

  it("treats a batch that is not found as an error before anything is written", async () => {
    stockService.lockBatches.mockRejectedValue(Object.assign(new Error("Batch not found."), { status: 404 }));
    await expect(pharmacyService.create(counter, sale([{ batchId: 9, quantity: 1 }]))).rejects.toMatchObject({ status: 404 });
    expect(repo.insertSale).not.toHaveBeenCalled();
  });

  it("refuses a patient of another campus or an inactive one", async () => {
    patients.getPatientById.mockResolvedValue({ id: 5, campusId: 2, isActive: true });
    await expect(pharmacyService.create(counter, sale([{ batchId: 9, quantity: 1 }], { patientId: 5 }))).rejects.toThrow(/Patient not found/);
    patients.getPatientById.mockResolvedValue({ id: 5, campusId: 1, isActive: false });
    await expect(pharmacyService.create(counter, sale([{ batchId: 9, quantity: 1 }], { patientId: 5 }))).rejects.toThrow(/inactive/);
  });
});

describe("create: a prescription sale", () => {
  const rx = (extra = {}) => ({ id: 50, consultationId: 30, patientId: 5, campusId: 1, consultationStatus: "COMPLETED", itemId: 4, quantity: 10, dispensed: 0, ...extra });
  const input = (qty = 10) => sale([{ batchId: 9, quantity: qty, prescriptionId: 50 }], { patientId: 5, consultationId: 30 });

  beforeEach(() => repo.lockPrescriptionsForDispense.mockResolvedValue([rx()]));

  it("dispenses a prescribed line and records it as a prescription sale", async () => {
    await pharmacyService.create(counter, input());
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ saleType: "PRESCRIPTION", patientId: 5, consultationId: 30 }), TX);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ prescriptionId: 50 }), TX);
  });

  it("never dispenses more than was prescribed, counting what was dispensed before", async () => {
    repo.lockPrescriptionsForDispense.mockResolvedValue([rx({ dispensed: 4 })]);
    await expect(pharmacyService.create(counter, input(7))).rejects.toThrow(/Only 6 is left/);
    await expect(pharmacyService.create(counter, input(6))).resolves.toBeDefined();
  });

  it("does not guard a prescription line that has no quantity", async () => {
    repo.lockPrescriptionsForDispense.mockResolvedValue([rx({ quantity: null })]);
    await expect(pharmacyService.create(counter, input(50))).resolves.toBeDefined();
  });

  it("refuses another patient's prescription, a different medicine, a typed (not stocked) medicine and an unfinished consultation", async () => {
    repo.lockPrescriptionsForDispense.mockResolvedValue([rx({ patientId: 6 })]);
    await expect(pharmacyService.create(counter, input())).rejects.toThrow(/not this patient/);
    repo.lockPrescriptionsForDispense.mockResolvedValue([rx({ itemId: 99 })]);
    await expect(pharmacyService.create(counter, input())).rejects.toThrow(/not the medicine/);
    repo.lockPrescriptionsForDispense.mockResolvedValue([rx({ itemId: null })]);
    await expect(pharmacyService.create(counter, input())).rejects.toThrow(/not the medicine/);
    repo.lockPrescriptionsForDispense.mockResolvedValue([rx()]);
    repo.getConsultationForDispense.mockResolvedValue({ id: 30, campusId: 1, patientId: 5, status: "IN_PROGRESS" });
    await expect(pharmacyService.create(counter, input())).rejects.toThrow(/not completed/);
    repo.getConsultationForDispense.mockResolvedValue({ id: 30, campusId: 1, patientId: 6, status: "COMPLETED" });
    await expect(pharmacyService.create(counter, input())).rejects.toThrow(/not this patient/);
    expect(repo.insertSale).not.toHaveBeenCalled();
  });
});

describe("prescriptions (for dispensing)", () => {
  it("groups the lines by consultation with what is left, and audits the read", async () => {
    repo.listPrescriptionsToDispense.mockResolvedValue([
      { consultationId: 30, visitNo: "OP1", visitDate: today, doctorName: "Dr. A", prescriptionId: 50, itemId: 4, medicineName: "Paracetamol", dose: "500 mg", frequency: "1-0-1", duration: "5 days", quantity: 10, dispensed: 4 },
      { consultationId: 30, visitNo: "OP1", visitDate: today, doctorName: "Dr. A", prescriptionId: 51, itemId: null, medicineName: "Herbal tonic", dose: null, frequency: null, duration: null, quantity: null, dispensed: 0 },
    ]);
    const groups = await pharmacyService.prescriptions(counter, 5);
    expect(groups).toHaveLength(1);
    expect(groups[0].lines.map((l) => [l.prescriptionId, l.remaining])).toEqual([[50, 6], [51, null]]);
    expect(repo.listPrescriptionsToDispense).toHaveBeenCalledWith(1, 5, addDays(today, -30));
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PRESCRIPTION_READ_FOR_DISPENSE" }));
  });

  it("refuses a patient of another campus", async () => {
    patients.getPatientById.mockResolvedValue({ id: 5, campusId: 2 });
    await expect(pharmacyService.prescriptions(counter, 5)).rejects.toThrow(/Patient not found/);
  });
});

describe("cancel", () => {
  beforeEach(() => repo.listLines.mockResolvedValue([{ batchId: 9, quantity: 10 }, { batchId: 12, quantity: 2 }]));

  it("puts the stock back batch by batch, gives a credit note and returns the money, in one transaction", async () => {
    repo.getSale.mockResolvedValue(standing({ paidAmount: "40.00" }));
    const r = await pharmacyService.cancel(manager, 70, { reason: "Wrong medicine", refund: { mode: "UPI", reference: "U1" } });
    expect(repo.markCancelled).toHaveBeenCalledWith({ id: 70, userId: manager.id, reason: "Wrong medicine", creditNoteNo: "RF0000002" }, TX);
    expect(stockService.restore).toHaveBeenCalledTimes(2);
    expect(stockService.restore).toHaveBeenCalledWith(TX, manager, { batchId: 9, departmentId: OLD_STORE, quantity: 10, saleId: 70, saleNo: "PS0000007" });
    expect(stockService.restore).toHaveBeenCalledWith(TX, manager, { batchId: 12, departmentId: OLD_STORE, quantity: 2, saleId: 70, saleNo: "PS0000007" });
    expect(storeMapService.resolveDepartment).not.toHaveBeenCalled(); // back into the sale's own store, not today's default
    expect(repo.insertRefund).toHaveBeenCalledWith(expect.objectContaining({ saleId: 70, amount: "40.00", mode: "UPI" }), TX);
    expect(r).toMatchObject({ creditNoteNo: "RF0000002", refundDue: "0.00" });
  });

  it("puts the stock back in batch id order whatever order the lines were sold in", async () => {
    repo.listLines.mockResolvedValue([{ batchId: 12, quantity: 2 }, { batchId: 9, quantity: 10 }, { batchId: 10, quantity: 1 }]);
    await pharmacyService.cancel(manager, 70, { reason: "Wrong medicine" });
    expect(stockService.restore.mock.calls.map((c) => c[2].batchId)).toEqual([9, 10, 12]);
  });

  it("leaves the money due when no refund is chosen, and needs the refund right only to return it", async () => {
    repo.getSale.mockResolvedValue(standing({ paidAmount: "40.00" }));
    const cancelOnly = makeActor({ permissions: ["PHARM.CANCEL.ADD"] });
    await expect(pharmacyService.cancel(cancelOnly, 70, { reason: "Wrong medicine", refund: { mode: "CASH" } })).rejects.toMatchObject({ status: 403 });
    expect(stockService.restore).not.toHaveBeenCalled();
    await expect(pharmacyService.cancel(cancelOnly, 70, { reason: "Wrong medicine" })).resolves.toMatchObject({ refundDue: "40.00" });
    expect(repo.insertRefund).not.toHaveBeenCalled();
  });

  it("is closed once the sale has a return: 409 SALE_HAS_RETURNS, nothing cancelled, no stock moved", async () => {
    returnRepo.countReturnsForSale.mockResolvedValue(1);
    await expect(pharmacyService.cancel(manager, 70, { reason: "Wrong medicine" })).rejects.toMatchObject({ code: "SALE_HAS_RETURNS", status: 409, message: "This sale has returns. Return the rest instead." });
    expect(returnRepo.countReturnsForSale).toHaveBeenCalledWith(TX, 70);
    expect(repo.markCancelled).not.toHaveBeenCalled();
    expect(stockService.restore).not.toHaveBeenCalled();
    expect(numbering.numberingService.issue).not.toHaveBeenCalled();
  });

  it("needs a reason and a sale that stands, and treats another campus's sale as not found", async () => {
    await expect(pharmacyService.cancel(manager, 70, { reason: " " })).rejects.toThrow();
    repo.getSale.mockResolvedValue(standing({ status: "CANCELLED", creditNoteNo: "RF1" }));
    await expect(pharmacyService.cancel(manager, 70, { reason: "Wrong medicine" })).rejects.toThrow(/already cancelled/);
    repo.getSale.mockResolvedValue(standing({ campusId: 2 }));
    await expect(pharmacyService.cancel(manager, 70, { reason: "Wrong medicine" })).rejects.toMatchObject({ code: "SALE_NOT_FOUND", status: 404 });
    repo.getSale.mockResolvedValue(standing());
    repo.markCancelled.mockResolvedValue(false);
    await expect(pharmacyService.cancel(manager, 70, { reason: "Wrong medicine" })).rejects.toMatchObject({ status: 409 });
    expect(stockService.restore).not.toHaveBeenCalled();
  });
});

describe("addPayments and refund (later)", () => {
  it("takes a later payment up to the balance and refuses more", async () => {
    repo.getSale.mockResolvedValue(standing({ paidAmount: "30.00" }));
    expect((await pharmacyService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "10" }] })).balance).toBe("0.00");
    await expect(pharmacyService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "10.01" }] })).rejects.toThrow(/balance is only/);
    repo.getSale.mockResolvedValue(standing({ status: "CANCELLED" }));
    await expect(pharmacyService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toThrow(/stands/);
  });

  it("returns part of what is due, never more, and only for a cancelled sale", async () => {
    repo.getSale.mockResolvedValue(standing({ status: "CANCELLED", creditNoteNo: "RF1", paidAmount: "40.00", refundedAmount: "10.00" }));
    expect(await pharmacyService.refund(manager, 70, { mode: "CASH", amount: "20" })).toMatchObject({ refundDue: "10.00" });
    await expect(pharmacyService.refund(manager, 70, { mode: "CASH", amount: "30.01" })).rejects.toThrow(/left to return/);
    repo.getSale.mockResolvedValue(standing({ paidAmount: "40.00" }));
    await expect(pharmacyService.refund(manager, 70, { mode: "CASH", amount: "1" })).rejects.toThrow(/cancelled sale/);
  });
});

describe("balance and payment status net of the returns' credit", () => {
  // Sale 100.00, paid 60.00, returns credited 40.00 (exact line totals): the sale is worth 60.00 now.
  it("addPayments counts the credit under the sale lock: nothing is owed, so more money is refused with the existing error", async () => {
    repo.getSale.mockResolvedValue(standing({ totalAmount: "100.00", paidAmount: "60.00" }));
    returnRepo.sumReturnsCreditedForSale.mockResolvedValue("40.00");
    await expect(pharmacyService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toThrow(/already paid/);
    expect(returnRepo.sumReturnsCreditedForSale).toHaveBeenCalledWith(TX, 70);
    expect(repo.insertPayment).not.toHaveBeenCalled();
  });

  it("addPayments allows up to the net balance and no more (paid 30, total 100, credit 40 -> 30 left)", async () => {
    repo.getSale.mockResolvedValue(standing({ totalAmount: "100.00", paidAmount: "30.00" }));
    returnRepo.sumReturnsCreditedForSale.mockResolvedValue("40.00");
    await expect(pharmacyService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "30.01" }] })).rejects.toThrow(/balance is only .*30\.00/);
    expect((await pharmacyService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "30" }] })).balance).toBe("0.00");
  });

  it("get(): balance 0 and refund due per the rules when paid equals the total less the credit", async () => {
    repo.getSaleDetail.mockResolvedValue({ id: 70, campusId: 1, saleNo: "PS1", status: "ACTIVE", totalAmount: "100.00", payments: [{ amount: "60.00" }], refunds: [] });
    returnRepo.countReturnsForSale.mockResolvedValue(1);
    returnRepo.sumReturnsCreditedForSale.mockResolvedValue("40.00");
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ balance: "0.00", refundDue: "0.00" });
  });

  it("lists show the sale as PAID with no balance (and the part-paid one as PART before the return)", async () => {
    const row = (extra) => ({ id: 70, status: "ACTIVE", totalAmount: "100.00", paidAmount: "60.00", refundedAmount: "0.00", returnCount: 0, returnsCredited: "0.00", ...extra });
    repo.listSalesOn.mockResolvedValue([row({}), row({ returnCount: 1, returnsCredited: "40.00" }), row({ returnCount: 1, returnsCredited: "70.00", paidAmount: "100.00" })]);
    const rows = await pharmacyService.listToday(manager);
    expect(rows.map((r) => [r.paymentStatus, r.balance, r.refundDue])).toEqual([
      ["PART", "40.00", "0.00"],
      ["PAID", "0.00", "0.00"],
      ["PAID", "0.00", "70.00"], // credit 70 of 100, all paid: effective 30, 70 owed back
    ]);
  });
});

describe("refund of a standing sale that has returns", () => {
  const withReturns = (extra = {}) => {
    repo.getSale.mockResolvedValue(standing({ paidAmount: "40.00", ...extra }));
    returnRepo.countReturnsForSale.mockResolvedValue(1);
    returnRepo.sumReturnsCreditedForSale.mockResolvedValue("15.00");
  };

  it("returns part of what the returns credited (paid 40, sale 40, credited 15 -> 15 due), never more", async () => {
    withReturns();
    expect(await pharmacyService.refund(manager, 70, { mode: "CASH", amount: "10" })).toMatchObject({ refundDue: "5.00" });
    expect(returnRepo.sumReturnsCreditedForSale).toHaveBeenCalledWith(TX, 70);
    await expect(pharmacyService.refund(manager, 70, { mode: "CASH", amount: "15.01" })).rejects.toThrow(/left to return/);
  });

  it("counts what was already given back", async () => {
    withReturns({ refundedAmount: "10.00" });
    await expect(pharmacyService.refund(manager, 70, { mode: "CASH", amount: "5.01" })).rejects.toThrow(/Only .*5\.00.* left to return/);
    expect(await pharmacyService.refund(manager, 70, { mode: "CASH", amount: "5" })).toMatchObject({ refundDue: "0.00" });
  });

  it("owes nothing while the unpaid part of the sale covers the credit", async () => {
    withReturns({ paidAmount: "20.00" }); // total 40, credited 15: 20 - (40 - 15) < 0
    await expect(pharmacyService.refund(manager, 70, { mode: "CASH", amount: "1" })).rejects.toThrow(/Nothing is left/);
  });
});

describe("get (the sale page and the printed copy)", () => {
  const detail = (extra = {}) => ({ id: 70, campusId: 1, saleNo: "PS0000007", status: "ACTIVE", totalAmount: "40.00", payments: [{ amount: "30.00" }], refunds: [], ...extra });

  it("adds what was paid and the balance, or the refund still due for a cancelled sale", async () => {
    repo.getSaleDetail.mockResolvedValue(detail());
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ paidAmount: "30.00", balance: "10.00", refundDue: "0.00" });
    repo.getSaleDetail.mockResolvedValue(detail({ status: "CANCELLED" }));
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ balance: "0.00", refundDue: "30.00" });
  });

  it("works out the refund due of a standing sale from the EXACT credit of its returns, and reports the returns", async () => {
    repo.getSaleDetail.mockResolvedValue(detail({ payments: [{ amount: "40.00" }] }));
    returnRepo.countReturnsForSale.mockResolvedValue(2);
    returnRepo.sumReturnsCreditedForSale.mockResolvedValue("15.00");
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ returnCount: 2, returnsCredited: "15.00", refundDue: "15.00", balance: "0.00" });
    repo.getSaleDetail.mockResolvedValue(detail({ payments: [{ amount: "40.00" }], refunds: [{ amount: "10.00" }] }));
    expect((await pharmacyService.get(manager, 70)).refundDue).toBe("5.00");
    repo.getSaleDetail.mockResolvedValue(detail({ payments: [{ amount: "10.00" }] })); // part paid: the credit is covered by the unpaid part
    expect((await pharmacyService.get(manager, 70)).refundDue).toBe("0.00");
  });

  it("a sale with no returns shows no refund due, as before", async () => {
    repo.getSaleDetail.mockResolvedValue(detail({ payments: [{ amount: "40.00" }] }));
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ returnCount: 0, returnsCredited: "0.00", refundDue: "0.00" });
  });

  it("needs the view right and treats a sale of another campus as not found", async () => {
    repo.getSaleDetail.mockResolvedValue(detail());
    await expect(pharmacyService.get(counter, 70)).rejects.toMatchObject({ status: 403 });
    repo.getSaleDetail.mockResolvedValue(detail({ campusId: 2 }));
    await expect(pharmacyService.get(manager, 70)).rejects.toMatchObject({ code: "SALE_NOT_FOUND", status: 404 });
  });
});

describe("collections", () => {
  const viewer = makeActor({ permissions: ["PHARM.ACCESS", "PHARM.VIEW"] });
  const range = { from: "2026-12-01", to: "2026-12-14" };

  it("needs the right to view pharmacy sales", async () => {
    await expect(pharmacyService.collections(counter, range)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.searchCollections).not.toHaveBeenCalled();
  });

  it("lists sales with the money to collect and to pay out worked out per row, with the totals of the whole search", async () => {
    repo.searchCollections.mockResolvedValue({
      total: 2, pageSize: 20, toCollect: "30.00", toPayOut: "20.00",
      rows: [
        { id: 1, saleNo: "PS1", status: "ACTIVE", totalAmount: "100.00", paidAmount: "70.00", refundedAmount: "0.00", returnsCredited: "0.00", returnCount: 0 },
        { id: 2, saleNo: "PS2", status: "ACTIVE", totalAmount: "100.00", paidAmount: "100.00", refundedAmount: "0.00", returnsCredited: "20.00", returnCount: 1 },
      ],
    });
    const r = await pharmacyService.collections(viewer, { ...range, kind: "ALL" });
    expect(repo.searchCollections).toHaveBeenCalledWith(expect.objectContaining({ campusId: 1, kind: "ALL", page: 1 }));
    expect(r).toMatchObject({ total: 2, page: 1, toCollect: "30.00", toPayOut: "20.00" });
    expect(r.rows.map((x) => [x.saleNo, x.balance, x.refundDue])).toEqual([["PS1", "30.00", "0.00"], ["PS2", "0.00", "20.00"]]);
  });

  it("refuses a range longer than 92 days", async () => {
    await expect(pharmacyService.collections(viewer, { from: "2026-01-01", to: "2026-12-14" })).rejects.toBeTruthy();
  });
});

describe("pendingPrescriptions", () => {
  authorizationCases({ name: "pharmacyService.pendingPrescriptions", right: "PHARM.PENDING.VIEW", call: (a) => pharmacyService.pendingPrescriptions(grantAlso(a, ["PHARM.ADD"])), untouched: () => expect(repo.listPendingPrescriptions).not.toHaveBeenCalled() });

  it("groups the medicines by consultation and says how much is left", async () => {
    repo.listPendingPrescriptions.mockResolvedValue([
      { consultationId: 3, patientId: 9, uhid: "UH1", patientName: "Asha", visitNo: "OP1", visitDate: today, doctorName: "Dr. Rao", prescriptionId: 31, itemId: 4, medicineName: "Paracetamol", quantity: 10, dispensed: 4 },
      { consultationId: 3, patientId: 9, uhid: "UH1", patientName: "Asha", visitNo: "OP1", visitDate: today, doctorName: "Dr. Rao", prescriptionId: 32, itemId: null, medicineName: "Herbal tonic", quantity: null, dispensed: 0 },
    ]);
    const groups = await pharmacyService.pendingPrescriptions(manager);
    expect(groups).toHaveLength(1);
    expect(groups[0].lines.map((l) => [l.medicineName, l.remaining])).toEqual([["Paracetamol", 6], ["Herbal tonic", null]]);
  });

  it("is part of the form options", async () => {
    stockRepo.listStockedBatches.mockResolvedValue([]);
    repo.listPendingPrescriptions.mockResolvedValue([]);
    expect((await pharmacyService.formOptions(manager)).pending).toEqual([]);
  });
});

describe("GST on a sale (the rate comes from the batch, added on top, split into CGST and SGST)", () => {
  it("adds the batch's GST to the sale total and stores it per line and for the sale", async () => {
    stockService.lockBatches.mockResolvedValue(new Map([[9, batch({ gstRate: "12.00" })]]));
    const r = await pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }])); // 40.00 + 12% = 44.80
    expect(r).toMatchObject({ totalAmount: "44.80", balance: "44.80" });
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ grossAmount: "40.00", cgstTotal: "2.40", sgstTotal: "2.40", totalAmount: "44.80" }), TX);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ gstRate: "12.00", taxableAmount: "40.00", cgstAmount: "2.40", sgstAmount: "2.40", netAmount: "40.00" }), TX);
  });

  it("refuses payments above the total with GST", async () => {
    stockService.lockBatches.mockResolvedValue(new Map([[9, batch({ gstRate: "12.00" })]]));
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { payments: [{ mode: "CASH", amount: "45" }] }))).rejects.toThrow(/more than the sale total/);
    expect(repo.insertSale).not.toHaveBeenCalled();
  });

  it("a batch with no GST rate sells at the MRP as before", async () => {
    await pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }]));
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ cgstTotal: "0.00", sgstTotal: "0.00", totalAmount: "40.00" }), TX);
  });
});

describe("create: editing a sale (cancel and re-sell)", () => {
  beforeEach(() => repo.listLines.mockResolvedValue([{ batchId: 9, quantity: 5 }]));

  it("cancels the old sale (credit note, stock back) and saves the new one in one transaction", async () => {
    numbering.numberingService.issue.mockImplementation(async (_c, { documentType }) => ({ number: 1, formatted: { PHARMACY_SALE: "PS0000008", REFUND: "RF0000002" }[documentType] }));
    const r = await pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }));
    expect(repo.markCancelled).toHaveBeenCalledWith(expect.objectContaining({ id: 70, creditNoteNo: "RF0000002" }), TX);
    expect(stockService.restore).toHaveBeenCalledWith(TX, manager, { batchId: 9, departmentId: OLD_STORE, quantity: 5, saleId: 70, saleNo: "PS0000007" });
    expect(stockService.lockBatches).toHaveBeenCalledWith(TX, manager, [9], PHARMACY_STORE);
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ departmentId: PHARMACY_STORE }), TX);
    expect(r).toMatchObject({ saleNo: "PS0000008", replaced: { saleNo: "PS0000007", creditNoteNo: "RF0000002" } });
  });

  it("locks the old sale BEFORE any plain read of the transaction (the store map), so a return committed while the edit waited is seen", async () => {
    const order = [];
    repo.lockSale.mockImplementation(async () => order.push("lockSale"));
    storeMapService.resolveDepartment.mockImplementation(async () => {
      order.push("resolveDepartment");
      return PHARMACY_STORE;
    });
    await pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }));
    expect(order).toEqual(["lockSale", "resolveDepartment"]);
    // A sale with returns is refused before the store map is even read.
    order.length = 0;
    returnRepo.countReturnsForSale.mockResolvedValue(1);
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }))).rejects.toMatchObject({ code: "SALE_HAS_RETURNS" });
    expect(order[0]).toBe("lockSale");
  });

  it("refuses to edit a sale that has returns (409 SALE_HAS_RETURNS): not cancelled, not re-sold", async () => {
    returnRepo.countReturnsForSale.mockResolvedValue(1);
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }))).rejects.toMatchObject({ code: "SALE_HAS_RETURNS", status: 409 });
    expect(repo.markCancelled).not.toHaveBeenCalled();
    expect(stockService.restore).not.toHaveBeenCalled();
    expect(repo.insertSale).not.toHaveBeenCalled();
  });

  it("does not even load a sale with returns into the edit screen", async () => {
    repo.getSaleDetail.mockResolvedValue({ id: 70, campusId: 1, saleNo: "PS0000007", status: "ACTIVE", totalAmount: "40.00", payments: [], refunds: [], lines: [] });
    returnRepo.countReturnsForSale.mockResolvedValue(1);
    await expect(pharmacyService.getForEdit(manager, 70)).rejects.toMatchObject({ code: "SALE_HAS_RETURNS", status: 409 });
  });

  it("needs the cancel right, and refuses a sale with payments or one already cancelled", async () => {
    await expect(pharmacyService.create(counter, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }))).rejects.toThrow();
    repo.getSale.mockResolvedValue(standing({ paidAmount: "10.00" }));
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }))).rejects.toThrow(/payments/);
    repo.getSale.mockResolvedValue(standing({ status: "CANCELLED" }));
    await expect(pharmacyService.create(manager, sale([{ batchId: 9, quantity: 10 }], { replacesSaleId: 70 }))).rejects.toThrow(/already cancelled/);
    expect(repo.insertSale).not.toHaveBeenCalled();
  });
});

describe("sales lists carry the returns (listToday and search)", () => {
  const row = (extra = {}) => ({ id: 70, saleNo: "PS0000007", status: "ACTIVE", totalAmount: "100.00", paidAmount: "100.00", refundedAmount: "0.00", returnsCredited: "0.00", returnCount: 0, ...extra });

  it("a standing sale without returns owes nothing back and has no returns flag", async () => {
    repo.listSalesOn.mockResolvedValue([row()]);
    const [r] = await pharmacyService.listToday(manager);
    expect(r).toMatchObject({ refundDue: "0.00", hasReturns: false, balance: "0.00" });
  });

  it("a standing sale with returns owes the exact credit (paid in full), never more than was paid less what was refunded", async () => {
    repo.listSalesOn.mockResolvedValue([row({ returnsCredited: "37.50", returnCount: 1 }), row({ id: 71, returnsCredited: "37.50", refundedAmount: "30.00", returnCount: 1 }), row({ id: 72, paidAmount: "60.00", returnsCredited: "37.50", returnCount: 1 })]);
    const [a, b, c] = await pharmacyService.listToday(manager);
    expect(a).toMatchObject({ refundDue: "37.50", hasReturns: true });
    expect(b.refundDue).toBe("7.50");
    expect(c.refundDue).toBe("0.00"); // 60 paid of 100: the credit comes off the unpaid 40 first
  });

  it("a cancelled sale still owes what it received and has not given back (it cannot have returns)", async () => {
    repo.listSalesOn.mockResolvedValue([row({ status: "CANCELLED", refundedAmount: "40.00" })]);
    expect((await pharmacyService.listToday(manager))[0]).toMatchObject({ refundDue: "60.00", balance: "0.00" });
  });

  it("search gives its rows the same figures", async () => {
    repo.searchSales.mockResolvedValue({ total: 1, pageSize: 20, rows: [row({ returnsCredited: "25.00", returnCount: 2 })] });
    const result = await pharmacyService.search(manager, { from: today, to: today });
    expect(result.rows[0]).toMatchObject({ refundDue: "25.00", hasReturns: true });
  });
});
