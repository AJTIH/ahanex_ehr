import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, grantAlso, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({ listStockedBatches: vi.fn() }));
vi.mock("@/features/inventory/services/stockService", () => ({ stockService: { lockBatches: vi.fn(), sell: vi.fn(), restore: vi.fn() } }));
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
  getConsultationForDispense: vi.fn(),
  listPrescriptionsToDispense: vi.fn(),
  listPendingPrescriptions: vi.fn(),
  lockPrescriptionsForDispense: vi.fn(),
  getSaleDetail: vi.fn(),
}));

const numbering = await import("@/features/numbering-series/services/numberingService");
const patients = await import("@/features/patient/repositories/patientRepository");
const stockRepo = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const repo = await import("@/features/pharmacy/repositories/pharmacyRepository");
const { auditService } = await import("@/services/auditService");
const { pharmacyService } = await import("@/features/pharmacy/services/pharmacyService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const ALL = ["PHARM.ACCESS", "PHARM.VIEW", "PHARM.ADD", "PHARM.DISCOUNT.ADD", "PHARM.PAYMENT.ADD", "PHARM.CANCEL.ADD", "PHARM.REFUND.ADD", "PHARM.PENDING.VIEW"];
const manager = makeActor({ permissions: ALL });
const counter = makeActor({ permissions: ["PHARM.ACCESS", "PHARM.ADD"] });

const batch = (extra = {}) => ({ id: 9, campusId: 1, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol 500 mg", unit: "TAB", batchNo: "B1", expiryDate: addDays(today, 200), unitCost: "2.50", mrp: "4.00", qtyOnHand: 100, ...extra });
const sale = (lines, extra = {}) => ({ lines, ...extra });
const standing = (extra = {}) => ({ id: 70, campusId: 1, saleNo: "PS0000007", totalAmount: "40.00", status: "ACTIVE", creditNoteNo: null, paidAmount: "0.00", refundedAmount: "0.00", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listPendingPrescriptions.mockResolvedValue([]);
  stockService.lockBatches.mockResolvedValue(new Map([[9, batch()]]));
  stockService.sell.mockResolvedValue(90);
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
    expect(stockService.lockBatches).toHaveBeenCalledWith(TX, counter, [9]);
    expect(repo.insertSale).toHaveBeenCalledWith(expect.objectContaining({ saleType: "COUNTER", patientId: null, grossAmount: "40.00", totalAmount: "40.00", createdBy: counter.id }), TX);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ saleId: 70, batchId: 9, itemName: "Paracetamol 500 mg", batchNo: "B1", quantity: 10, rate: "4.00", amount: "40.00", netAmount: "40.00" }), TX);
    expect(stockService.sell).toHaveBeenCalledWith(TX, counter, { batch: batch(), quantity: 10, saleId: 70, saleNo: "PS0000007" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PHARMACY_SALE_CREATED", entityId: 70 }), TX);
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
    expect(stockService.restore).toHaveBeenCalledWith(TX, manager, { batchId: 9, quantity: 10, saleId: 70, saleNo: "PS0000007" });
    expect(repo.insertRefund).toHaveBeenCalledWith(expect.objectContaining({ saleId: 70, amount: "40.00", mode: "UPI" }), TX);
    expect(r).toMatchObject({ creditNoteNo: "RF0000002", refundDue: "0.00" });
  });

  it("leaves the money due when no refund is chosen, and needs the refund right only to return it", async () => {
    repo.getSale.mockResolvedValue(standing({ paidAmount: "40.00" }));
    const cancelOnly = makeActor({ permissions: ["PHARM.CANCEL.ADD"] });
    await expect(pharmacyService.cancel(cancelOnly, 70, { reason: "Wrong medicine", refund: { mode: "CASH" } })).rejects.toMatchObject({ status: 403 });
    expect(stockService.restore).not.toHaveBeenCalled();
    await expect(pharmacyService.cancel(cancelOnly, 70, { reason: "Wrong medicine" })).resolves.toMatchObject({ refundDue: "40.00" });
    expect(repo.insertRefund).not.toHaveBeenCalled();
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

describe("get (the sale page and the printed copy)", () => {
  const detail = (extra = {}) => ({ id: 70, campusId: 1, saleNo: "PS0000007", status: "ACTIVE", totalAmount: "40.00", payments: [{ amount: "30.00" }], refunds: [], ...extra });

  it("adds what was paid and the balance, or the refund still due for a cancelled sale", async () => {
    repo.getSaleDetail.mockResolvedValue(detail());
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ paidAmount: "30.00", balance: "10.00", refundDue: "0.00" });
    repo.getSaleDetail.mockResolvedValue(detail({ status: "CANCELLED" }));
    expect(await pharmacyService.get(manager, 70)).toMatchObject({ balance: "0.00", refundDue: "30.00" });
  });

  it("needs the view right and treats a sale of another campus as not found", async () => {
    repo.getSaleDetail.mockResolvedValue(detail());
    await expect(pharmacyService.get(counter, 70)).rejects.toMatchObject({ status: 403 });
    repo.getSaleDetail.mockResolvedValue(detail({ campusId: 2 }));
    await expect(pharmacyService.get(manager, 70)).rejects.toMatchObject({ code: "SALE_NOT_FOUND", status: 404 });
  });
});

describe("pendingPrescriptions", () => {
  authorizationCases({ name: "pharmacyService.pendingPrescriptions", right: "PHARM.PENDING.VIEW", call: (a) => pharmacyService.pendingPrescriptions(grantAlso(a, ["PHARM.ADD"])), untouched: () => expect(repo.listPendingPrescriptions).not.toHaveBeenCalled() });

  it("groups the medicines by patient and says how much is left", async () => {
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
