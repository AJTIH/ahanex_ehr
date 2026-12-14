import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The purchase return service with its repositories mocked. stockService is the real one (over a mocked stock repository), so the stock side of
// a return (lock order, the store's balance, the ledger row) is exercised as it runs; its two methods used here are spied on, not replaced.

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({
  getBatchByNoForUpdate: vi.fn(),
  getBatchForUpdate: vi.fn(),
  insertBatch: vi.fn(),
  getStockForUpdate: vi.fn(),
  setStockQuantity: vi.fn(),
  insertLedger: vi.fn(),
}));
vi.mock("@/features/purchase/repositories/purchaseOrderRepository", () => ({ getCampusTax: vi.fn() }));
vi.mock("@/features/purchase/repositories/goodsReceiptRepository", () => ({ listReceiptLines: vi.fn() }));
vi.mock("@/features/purchase/repositories/purchaseReturnRepository", () => ({
  insertReturn: vi.fn(),
  insertReturnLine: vi.fn(),
  getReturn: vi.fn(),
  findReturnByRequestId: vi.fn(),
  listReturnLines: vi.fn(),
  listReturns: vi.fn(),
  getReceiptForReturn: vi.fn(),
  listReturnableReceipts: vi.fn(),
  lockReceipt: vi.fn(),
  getReceiptLinesForReturn: vi.fn(),
  sumCreditedByReceiptLine: vi.fn(),
  sumReturnedByReceiptLine: vi.fn(),
  sumReturnedForView: vi.fn(),
  storeQuantities: vi.fn(),
}));

const repo = await import("@/features/purchase/repositories/purchaseReturnRepository");
const grRepo = await import("@/features/purchase/repositories/goodsReceiptRepository");
const poRepo = await import("@/features/purchase/repositories/purchaseOrderRepository");
const stock = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { errors } = await import("@/lib/errors");
const { purchaseReturnService } = await import("@/features/purchase/services/purchaseReturnService");
const { returnLineFigures, returnTotals } = await import("@/features/purchase/rules/return-rules");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const lockSpy = vi.spyOn(stockService, "lockStoreBatches");
const returnSpy = vi.spyOn(stockService, "returnToSupplier");

const today = todayInClinic();
const admin = makeActor({ permissions: ["PUR.RETURN.VIEW", "PUR.RETURN.ADD", "PUR.RETURN.PRINT"] });
const REQUEST = "33333333-3333-4333-8333-333333333333";
const STORE = 7;
const RECEIPT_ID = 60;
const RETURN_ID = 70;

const receiptHeader = (extra = {}) => ({
  id: RECEIPT_ID,
  campusId: 1,
  receiptNo: "GR0000060",
  receiptDate: addDays(today, -10),
  supplierId: 3,
  supplierCode: "SUP1",
  supplierName: "Acme",
  supplierGstin: "32AAAAA0000A1Z5",
  supplierStateCode: "32",
  departmentId: STORE,
  departmentName: "Main store",
  supplyType: "INTRA",
  supplierInvoiceNo: "INV-1",
  invoiceDate: addDays(today, -10),
  totalAmount: "217.00",
  ...extra,
});
// Line A: 10 billed + 2 free, CGST + SGST. Line B: 5 billed, IGST, on a LOWER batch id (so stock order differs from line order).
const lineA = (extra = {}) => ({
  id: 101,
  lineNo: 1,
  itemId: 4,
  itemCode: "PARA",
  itemName: "Paracetamol",
  unit: "TAB",
  hsnCode: "30049099",
  batchId: 9,
  batchNo: "B1",
  expiryDate: addDays(today, 200),
  quantity: 10,
  freeQuantity: 2,
  unitCost: "10.00",
  mrp: "15.00",
  gstRate: "12.00",
  taxableAmount: "100.00",
  cgstAmount: "6.00",
  sgstAmount: "6.00",
  igstAmount: "0.00",
  lineTotal: "112.00",
  ...extra,
});
const lineB = (extra = {}) => ({
  id: 102,
  lineNo: 2,
  itemId: 5,
  itemCode: "IBU",
  itemName: "Ibuprofen",
  unit: "TAB",
  hsnCode: "30049099",
  batchId: 8,
  batchNo: "B2",
  expiryDate: addDays(today, -5),
  quantity: 5,
  freeQuantity: 0,
  unitCost: "20.00",
  mrp: "30.00",
  gstRate: "5.00",
  taxableAmount: "100.00",
  cgstAmount: "0.00",
  sgstAmount: "0.00",
  igstAmount: "5.00",
  lineTotal: "105.00",
  ...extra,
});
const batches = {
  9: { id: 9, campusId: 1, itemId: 4, itemCode: "PARA", itemName: "Paracetamol", unit: "TAB", batchNo: "B1", expiryDate: addDays(today, 200), unitCost: "10.00", mrp: "15.00", gstRate: "12.00" },
  8: { id: 8, campusId: 1, itemId: 5, itemCode: "IBU", itemName: "Ibuprofen", unit: "TAB", batchNo: "B2", expiryDate: addDays(today, -5), unitCost: "20.00", mrp: "30.00", gstRate: "5.00" },
};
const zeroSums = () => ({ returnedQuantity: 0, creditQuantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00", igst: "0.00" });
const returnRow = (extra = {}) => ({
  id: RETURN_ID,
  campusId: 1,
  returnNo: "DN0000070",
  receiptId: RECEIPT_ID,
  receiptNo: "GR0000060",
  supplyType: "INTRA",
  supplierId: 3,
  supplierCode: "SUP1",
  supplierName: "Acme",
  supplierGstin: "32AAAAA0000A1Z5",
  supplierStateCode: "32",
  departmentId: STORE,
  departmentName: "Main store",
  returnDate: today,
  reason: "Damaged",
  discountTotal: "0.00",
  taxableTotal: "30.00",
  cgstTotal: "1.80",
  sgstTotal: "1.80",
  igstTotal: "0.00",
  roundOff: "0.40",
  totalAmount: "34.00",
  requestId: REQUEST,
  lineCount: 1,
  ...extra,
});
const input = (extra = {}) => ({ receiptId: RECEIPT_ID, returnDate: today, supplierCreditNoteNo: null, reason: "Damaged in transit", lines: [{ receiptLineId: 101, quantity: 5 }], requestId: REQUEST, ...extra });

let onHand;
let credited;

beforeEach(() => {
  vi.clearAllMocks();
  onHand = { 9: 50, 8: 50 };
  credited = new Map();
  repo.findReturnByRequestId.mockResolvedValue(null);
  // The repository is campus-scoped: another campus's receipt / return reads as missing.
  repo.getReceiptForReturn.mockImplementation(async (id, campusId) => (id === RECEIPT_ID && campusId === 1 ? receiptHeader() : null));
  repo.lockReceipt.mockResolvedValue();
  repo.getReceiptLinesForReturn.mockResolvedValue([lineA(), lineB()]);
  repo.sumCreditedByReceiptLine.mockImplementation(async (ids) => new Map(ids.map((id) => [id, credited.get(id) ?? zeroSums()])));
  repo.sumReturnedForView.mockImplementation(async (ids) => new Map(ids.map((id) => [id, credited.get(id) ?? zeroSums()])));
  repo.storeQuantities.mockImplementation(async (_campus, _dept, ids) => new Map(ids.map((id) => [id, onHand[id] ?? 0])));
  repo.insertReturn.mockResolvedValue(RETURN_ID);
  repo.insertReturnLine.mockResolvedValue(1);
  repo.getReturn.mockImplementation(async (id, campusId) => (id === RETURN_ID && campusId === 1 ? returnRow() : null));
  repo.listReturnLines.mockResolvedValue([]);
  repo.listReturns.mockResolvedValue({ rows: [], total: 0 });
  repo.listReturnableReceipts.mockResolvedValue([receiptHeader()]);
  grRepo.listReceiptLines.mockResolvedValue([lineA(), lineB()]);
  poRepo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: "32", gstin: "32BBBBB0000B1Z5" });
  stock.getBatchForUpdate.mockImplementation(async (id) => batches[id] ?? null);
  stock.getStockForUpdate.mockImplementation(async ({ batchId }) => onHand[batchId] ?? 0);
  numberingService.issue.mockResolvedValue({ number: 70, formatted: "DN0000070" });
});

const nothingWritten = () => {
  expect(numberingService.issue).not.toHaveBeenCalled();
  expect(repo.insertReturn).not.toHaveBeenCalled();
  expect(repo.insertReturnLine).not.toHaveBeenCalled();
  expect(stock.setStockQuantity).not.toHaveBeenCalled();
  expect(stock.insertLedger).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
// After a refusal inside the transaction (the number may have been issued there and rolled back): no document, stock or audit row.
const noDocumentWritten = () => {
  expect(repo.insertReturn).not.toHaveBeenCalled();
  expect(repo.insertReturnLine).not.toHaveBeenCalled();
  expect(stock.setStockQuantity).not.toHaveBeenCalled();
  expect(stock.insertLedger).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
const paise = (v) => Math.round(Number(v) * 100);

authorizationCases({ name: "purchaseReturnService.formOptions", right: "PUR.RETURN.ADD", call: (a) => purchaseReturnService.formOptions(a), untouched: () => expect(repo.listReturnableReceipts).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseReturnService.receiptForReturn", right: "PUR.RETURN.ADD", call: (a) => purchaseReturnService.receiptForReturn(a, RECEIPT_ID), untouched: () => expect(repo.getReceiptForReturn).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseReturnService.save", right: "PUR.RETURN.ADD", call: (a) => purchaseReturnService.save(a, input()), untouched: nothingWritten });
authorizationCases({ name: "purchaseReturnService.listRecent", right: "PUR.RETURN.VIEW", call: (a) => purchaseReturnService.listRecent(a, {}), untouched: () => expect(repo.listReturns).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseReturnService.get", right: "PUR.RETURN.VIEW", call: (a) => purchaseReturnService.get(a, RETURN_ID), untouched: () => expect(repo.getReturn).not.toHaveBeenCalled() });
authorizationCases({ name: "purchaseReturnService.document", right: "PUR.RETURN.PRINT", call: (a) => purchaseReturnService.document(a, RETURN_ID), untouched: () => expect(repo.getReturn).not.toHaveBeenCalled() });

describe("purchaseReturnService: the goods receipt rights do not open it", () => {
  it("refuses a user who holds only PUR.GRN.*", async () => {
    const grn = makeActor({ permissions: ["PUR.GRN.ACCESS", "PUR.GRN.VIEW", "PUR.GRN.ADD", "PUR.GRN.PRINT"] });
    await expect(purchaseReturnService.save(grn, input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(purchaseReturnService.listRecent(grn, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    nothingWritten();
  });
});

describe("purchaseReturnService: records of another campus are not found", () => {
  const elsewhere = makeActor({ campusId: 2, permissions: ["PUR.RETURN.VIEW", "PUR.RETURN.ADD", "PUR.RETURN.PRINT"] });

  it("a receipt of another campus is a 404 for the screen and for the save, and nothing is written", async () => {
    await expect(purchaseReturnService.receiptForReturn(elsewhere, RECEIPT_ID)).rejects.toMatchObject({ code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
    await expect(purchaseReturnService.save(elsewhere, input())).rejects.toMatchObject({ code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
    expect(repo.getReceiptForReturn).toHaveBeenCalledWith(RECEIPT_ID, 2, TX);
    expect(repo.lockReceipt).not.toHaveBeenCalled();
    expect(repo.getReceiptLinesForReturn).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("a return of another campus is a 404 for get and document (and the print is not audited)", async () => {
    await expect(purchaseReturnService.get(elsewhere, RETURN_ID)).rejects.toMatchObject({ code: "PURCHASE_RETURN_NOT_FOUND", status: 404 });
    await expect(purchaseReturnService.document(elsewhere, RETURN_ID)).rejects.toMatchObject({ code: "PURCHASE_RETURN_NOT_FOUND", status: 404 });
    // Even if a row of another campus came back, it is refused.
    repo.getReturn.mockResolvedValue(returnRow({ campusId: 2 }));
    await expect(purchaseReturnService.get(admin, RETURN_ID)).rejects.toMatchObject({ code: "PURCHASE_RETURN_NOT_FOUND" });
    await expect(purchaseReturnService.document(admin, RETURN_ID)).rejects.toMatchObject({ code: "PURCHASE_RETURN_NOT_FOUND" });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("an id that is not a number is a 404 without a read", async () => {
    await expect(purchaseReturnService.get(admin, "abc")).rejects.toMatchObject({ status: 404 });
    await expect(purchaseReturnService.receiptForReturn(admin, "abc")).rejects.toMatchObject({ status: 404 });
    expect(repo.getReturn).not.toHaveBeenCalled();
    expect(repo.getReceiptForReturn).not.toHaveBeenCalled();
  });
});

describe("purchaseReturnService.formOptions", () => {
  it("offers the receipts of the last year to pick from (bounded by date)", async () => {
    const options = await purchaseReturnService.formOptions(admin);
    expect(options.today).toBe(today);
    expect(options.receipts).toEqual([expect.objectContaining({ id: RECEIPT_ID, receiptNo: "GR0000060" })]);
    expect(repo.listReturnableReceipts).toHaveBeenCalledWith(1, { from: addDays(today, -365), to: today });
  });
});

describe("purchaseReturnService.receiptForReturn", () => {
  it("shows per line received, already returned, on hand, returnable, rate and GST - and takes no lock", async () => {
    credited.set(101, { returnedQuantity: 3, creditQuantity: 1, taxable: "10.00", cgst: "0.60", sgst: "0.60", igst: "0.00" });
    onHand[9] = 7;
    const { receipt, lines } = await purchaseReturnService.receiptForReturn(admin, RECEIPT_ID);
    expect(receipt).toMatchObject({ id: RECEIPT_ID, departmentId: STORE, supplierId: 3 });
    expect(lines[0]).toMatchObject({
      receiptLineId: 101,
      itemName: "Paracetamol",
      quantity: 10,
      freeQuantity: 2,
      received: 12,
      returned: 3,
      onHand: 7,
      returnable: 7, // min(12 - 3, 7)
      unitCost: "10.00",
      gstRate: "12.00",
      taxableAmount: "100.00",
      cgstAmount: "6.00",
      sgstAmount: "6.00",
      creditedBefore: { creditQuantity: 1, taxable: "10.00", cgst: "0.60", sgst: "0.60", igst: "0.00" },
    });
    expect(lines[1]).toMatchObject({ receiptLineId: 102, received: 5, returned: 0, onHand: 50, returnable: 5, igstAmount: "5.00" });
    expect(repo.storeQuantities).toHaveBeenCalledWith(1, STORE, [9, 8]);
    expect(repo.lockReceipt).not.toHaveBeenCalled();
    expect(repo.getReceiptLinesForReturn).not.toHaveBeenCalled();
    expect(repo.sumCreditedByReceiptLine).not.toHaveBeenCalled();
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
    expect(stock.getBatchForUpdate).not.toHaveBeenCalled();
  });
});

describe("purchaseReturnService.listRecent / get / document", () => {
  it("is bounded to the last 30 days by default, a page at a time, with the filters passed on", async () => {
    const result = await purchaseReturnService.listRecent(admin, { supplierId: "3", q: "DN00" });
    const args = repo.listReturns.mock.calls[0][1];
    expect(repo.listReturns.mock.calls[0][0]).toBe(1);
    expect(args).toMatchObject({ from: addDays(today, -30), to: today, supplierId: 3, q: "DN00", offset: 0 });
    expect(args.limit).toBeGreaterThan(0);
    expect(result).toMatchObject({ page: 1, total: 0 });
  });

  it("refuses a range that ends before it starts", async () => {
    await expect(purchaseReturnService.listRecent(admin, { from: "2026-12-02", to: "2026-12-01" })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/after the end/) });
    expect(repo.listReturns).not.toHaveBeenCalled();
  });

  it("gets the return of this campus with its lines", async () => {
    repo.listReturnLines.mockResolvedValue([{ id: 1, lineNo: 1 }]);
    const view = await purchaseReturnService.get(admin, RETURN_ID);
    expect(repo.getReturn).toHaveBeenCalledWith(RETURN_ID, 1);
    expect(view).toMatchObject({ purchaseReturn: { id: RETURN_ID, returnNo: "DN0000070" }, lines: [{ id: 1 }] });
  });

  it("prints with both GSTINs, the tax split and the totals, and audits the print", async () => {
    const doc = await purchaseReturnService.document(admin, RETURN_ID);
    expect(doc.supplier.gstin).toBe("32AAAAA0000A1Z5");
    expect(doc.clinic.gstin).toBe("32BBBBB0000B1Z5");
    expect(doc.tax).toMatchObject({ cgst: "1.80", sgst: "1.80", igst: "0.00" });
    expect(doc.totals).toMatchObject({ taxable: "30.00", roundOff: "0.40", total: "34.00" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PURCHASE_RETURN_PRINTED", entityType: "purchase_returns", entityId: RETURN_ID }), TX);
  });
});

describe("purchaseReturnService.save: the posting", () => {
  it("follows the binding order, writes header, line, stock and ledger in one transaction and audits there", async () => {
    const result = await purchaseReturnService.save(admin, input());
    expect(result).toEqual({ id: RETURN_ID, returnNo: "DN0000070", totalAmount: "34.00", lineCount: 1 });

    expect(repo.findReturnByRequestId).toHaveBeenCalledWith(1, REQUEST, TX);
    expect(repo.getReceiptForReturn).toHaveBeenCalledWith(RECEIPT_ID, 1, TX);
    expect(repo.lockReceipt).toHaveBeenCalledWith(RECEIPT_ID, TX);
    expect(repo.getReceiptLinesForReturn).toHaveBeenCalledWith(RECEIPT_ID, TX);
    expect(lockSpy).toHaveBeenCalledWith(TX, admin, [{ batchId: 9, departmentId: STORE }]);
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "DEBIT_NOTE" });
    expect(repo.sumCreditedByReceiptLine).toHaveBeenCalledWith([101], TX);

    const order = (fn) => fn.mock.invocationCallOrder[0];
    expect(order(repo.findReturnByRequestId)).toBeLessThan(order(repo.getReceiptForReturn));
    expect(order(repo.getReceiptForReturn)).toBeLessThan(order(repo.lockReceipt));
    // The receipt mutex before its lines are read, both before any batch is locked.
    expect(order(repo.lockReceipt)).toBeLessThan(order(repo.getReceiptLinesForReturn));
    expect(order(repo.getReceiptLinesForReturn)).toBeLessThan(order(stock.getBatchForUpdate));
    expect(order(stock.getBatchForUpdate)).toBeLessThan(order(numberingService.issue));
    // Ruling 2: the number BEFORE the FOR SHARE read of earlier returns.
    expect(order(numberingService.issue)).toBeLessThan(order(repo.sumCreditedByReceiptLine));
    expect(order(repo.sumCreditedByReceiptLine)).toBeLessThan(order(repo.insertReturn));
    expect(order(repo.insertReturnLine)).toBeLessThan(order(stock.setStockQuantity));
    expect(order(stock.insertLedger)).toBeLessThan(order(auditService.record));

    // 5 of a line with 2 free and nothing returned before: 3 credit units at 10.00, 12% intra-state.
    expect(repo.insertReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        campusId: 1,
        returnNo: "DN0000070",
        receiptId: RECEIPT_ID,
        supplierId: 3,
        departmentId: STORE,
        returnDate: today,
        reason: "Damaged in transit",
        discountTotal: "0.00",
        taxableTotal: "30.00",
        cgstTotal: "1.80",
        sgstTotal: "1.80",
        igstTotal: "0.00",
        roundOff: "0.40",
        totalAmount: "34.00",
        requestId: REQUEST,
        createdBy: admin.id,
      }),
      TX,
    );
    expect(repo.insertReturnLine).toHaveBeenCalledWith(
      {
        returnId: RETURN_ID,
        lineNo: 1,
        receiptLineId: 101,
        itemId: 4,
        batchId: 9,
        quantity: 5,
        creditQuantity: 3,
        unitCost: "10.00",
        gstRate: "12.00",
        taxableAmount: "30.00",
        cgstAmount: "1.80",
        sgstAmount: "1.80",
        igstAmount: "0.00",
        lineTotal: "33.60",
      },
      TX,
    );
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: STORE, batchId: 9, quantity: 45 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      expect.objectContaining({ departmentId: STORE, batchId: 9, itemId: 4, movementType: "PURCHASE_RETURN", sourceType: "PURCHASE_RETURN", sourceId: RETURN_ID, quantity: -5, balanceAfter: 45 }),
      TX,
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "PURCHASE_RETURN_SAVED",
        entityType: "purchase_returns",
        entityId: RETURN_ID,
        newValues: { returnNo: "DN0000070", receiptId: RECEIPT_ID, supplierId: 3, departmentId: STORE, returnDate: today, lineCount: 1, taxableTotal: "30.00", totalAmount: "34.00" },
      }),
      TX,
    );
  });

  it("takes the store and the supplier from the receipt, never from the form", async () => {
    await purchaseReturnService.save(admin, input({ departmentId: 99, supplierId: 99 }));
    expect(repo.insertReturn).toHaveBeenCalledWith(expect.objectContaining({ departmentId: STORE, supplierId: 3 }), TX);
    expect(lockSpy).toHaveBeenCalledWith(TX, admin, [{ batchId: 9, departmentId: STORE }]);
  });

  it("posts the stock per line in ascending batch id while the lines keep the form's order", async () => {
    await purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 101, quantity: 2 }, { receiptLineId: 102, quantity: 1 }] }));
    expect(returnSpy.mock.calls.map((c) => c[2].batch.id)).toEqual([8, 9]);
    expect(returnSpy.mock.calls.map((c) => c[2].quantity)).toEqual([1, 2]);
    expect(returnSpy.mock.calls.every((c) => c[0] === TX && c[2].departmentId === STORE && c[2].returnId === RETURN_ID && c[2].returnNo === "DN0000070")).toBe(true);
    expect(stock.insertLedger.mock.calls.map((c) => c[0].batchId)).toEqual([8, 9]);
    expect(repo.insertReturnLine.mock.calls.map((c) => [c[0].lineNo, c[0].receiptLineId])).toEqual([
      [1, 101],
      [2, 102],
    ]);
    expect(lockSpy).toHaveBeenCalledWith(TX, admin, [
      { batchId: 9, departmentId: STORE },
      { batchId: 8, departmentId: STORE },
    ]);
  });

  it("returns an expired batch (the usual reason)", async () => {
    await purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 102, quantity: 1 }] }));
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ batchId: 8, quantity: -1, movementType: "PURCHASE_RETURN" }), TX);
  });
});

describe("purchaseReturnService.save: figures", () => {
  it("copies the supply split of the receipt line: an IGST line posts IGST only, a CGST + SGST line posts those", async () => {
    await purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 101, quantity: 5 }, { receiptLineId: 102, quantity: 2 }] }));
    const [a, b] = repo.insertReturnLine.mock.calls.map((c) => c[0]);
    expect(a).toMatchObject({ creditQuantity: 3, taxableAmount: "30.00", cgstAmount: "1.80", sgstAmount: "1.80", igstAmount: "0.00", lineTotal: "33.60" });
    // 2 of 5 billed at taxable 100.00: 40.00, IGST 5% = 2.00.
    expect(b).toMatchObject({ creditQuantity: 2, unitCost: "20.00", gstRate: "5.00", taxableAmount: "40.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "2.00", lineTotal: "42.00" });
  });

  it("header totals equal the line sums and total = taxable + tax + round_off (|round_off| <= 0.50)", async () => {
    await purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 101, quantity: 5 }, { receiptLineId: 102, quantity: 2 }] }));
    const header = repo.insertReturn.mock.calls[0][0];
    const lines = repo.insertReturnLine.mock.calls.map((c) => c[0]);
    const sum = (key) => lines.reduce((t, l) => t + paise(l[key]), 0);
    expect(paise(header.taxableTotal)).toBe(sum("taxableAmount"));
    expect(paise(header.cgstTotal)).toBe(sum("cgstAmount"));
    expect(paise(header.sgstTotal)).toBe(sum("sgstAmount"));
    expect(paise(header.igstTotal)).toBe(sum("igstAmount"));
    expect(paise(header.taxableTotal) + paise(header.cgstTotal) + paise(header.sgstTotal) + paise(header.igstTotal) + paise(header.roundOff)).toBe(paise(header.totalAmount));
    expect(Math.abs(paise(header.roundOff))).toBeLessThanOrEqual(50);
    expect(header).toMatchObject({ taxableTotal: "70.00", cgstTotal: "1.80", sgstTotal: "1.80", igstTotal: "2.00", roundOff: "0.40", totalAmount: "76.00" });
    lines.forEach((l) => expect(paise(l.taxableAmount) + paise(l.cgstAmount) + paise(l.sgstAmount) + paise(l.igstAmount)).toBe(paise(l.lineTotal)));
    expect(header).toMatchObject(returnTotals(lines));
  });

  it("free units come back first at no credit (a zero line is still posted)", async () => {
    await purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 101, quantity: 2 }] }));
    expect(repo.insertReturnLine.mock.calls[0][0]).toMatchObject({ quantity: 2, creditQuantity: 0, taxableAmount: "0.00", lineTotal: "0.00" });
    expect(repo.insertReturn.mock.calls[0][0]).toMatchObject({ totalAmount: "0.00", roundOff: "0.00" });
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ quantity: -2 }), TX);
  });

  it("the closing return credits exactly what is left of the line (cumulative maths with the earlier returns)", async () => {
    // Earlier: 5 returned (2 free + 3 credited) worth 30.00 + 1.80 + 1.80. Now the last 7.
    credited.set(101, { returnedQuantity: 5, creditQuantity: 3, taxable: "30.00", cgst: "1.80", sgst: "1.80", igst: "0.00" });
    await purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 101, quantity: 7 }] }));
    const line = repo.insertReturnLine.mock.calls[0][0];
    expect(line).toMatchObject({ quantity: 7, creditQuantity: 7, taxableAmount: "70.00", cgstAmount: "4.20", sgstAmount: "4.20", igstAmount: "0.00" });
    expect(line).toMatchObject(
      (({ taxableAmount, cgstAmount, sgstAmount, igstAmount, lineTotal }) => ({ taxableAmount, cgstAmount, sgstAmount, igstAmount, lineTotal }))(
        returnLineFigures({ receiptLine: lineA(), creditedBefore: { creditQuantity: 3, taxable: "30.00", cgst: "1.80", sgst: "1.80", igst: "0.00" }, creditUnits: 7 }),
      ),
    );
    expect(paise("30.00") + paise(line.taxableAmount)).toBe(paise(lineA().taxableAmount));
    expect(paise("1.80") + paise(line.cgstAmount)).toBe(paise(lineA().cgstAmount));
  });

  it("a rule that throws (earlier returns that do not match the line) becomes a validation refusal naming the item", async () => {
    credited.set(101, { returnedQuantity: 0, creditQuantity: 9, taxable: "0.00", cgst: "0.00", sgst: "0.00", igst: "0.00" });
    await expect(purchaseReturnService.save(admin, input())).rejects.toMatchObject({ status: 400, code: "VALIDATION_ERROR", message: expect.stringMatching(/^Paracetamol, batch B1: /) });
    noDocumentWritten();
  });
});

describe("purchaseReturnService.save: refusals", () => {
  it("refuses a line of another receipt", async () => {
    await expect(purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 999, quantity: 1 }] }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not a line of this goods receipt/) });
    expect(lockSpy).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses the same receipt line twice in one return", async () => {
    const lines = [
      { receiptLineId: 101, quantity: 1 },
      { receiptLineId: 101, quantity: 2 },
    ];
    await expect(purchaseReturnService.save(admin, input({ lines }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^Paracetamol, batch B1 is on the return twice/) });
    nothingWritten();
  });

  it("refuses a quantity above what is still returnable (received less returned), naming the item", async () => {
    credited.set(101, { returnedQuantity: 10, creditQuantity: 8, taxable: "80.00", cgst: "4.80", sgst: "4.80", igst: "0.00" });
    await expect(purchaseReturnService.save(admin, input({ lines: [{ receiptLineId: 101, quantity: 3 }] }))).rejects.toMatchObject({
      status: 400,
      message: "Paracetamol, batch B1: only 2 TAB still to return (3 entered).",
    });
    noDocumentWritten();
  });

  it("refuses a quantity above what the receipt's store holds of the batch now (stock sold meanwhile)", async () => {
    onHand[9] = 4;
    await expect(purchaseReturnService.save(admin, input())).rejects.toMatchObject({ status: 400, message: "Paracetamol, batch B1: only 4 TAB still to return (5 entered)." });
    noDocumentWritten();
  });

  it("refuses a return date in the future or before the goods were received", async () => {
    await expect(purchaseReturnService.save(admin, input({ returnDate: addDays(today, 1) }))).rejects.toThrow(/future/);
    await expect(purchaseReturnService.save(admin, input({ returnDate: addDays(today, -11) }))).rejects.toThrow(/before the goods were received/);
    nothingWritten();
  });

  it("refuses a malformed payload before any read", async () => {
    await expect(purchaseReturnService.save(admin, input({ lines: [] }))).rejects.toBeTruthy();
    await expect(purchaseReturnService.save(admin, input({ reason: "x" }))).rejects.toBeTruthy();
    await expect(purchaseReturnService.save(admin, input({ requestId: "nope" }))).rejects.toBeTruthy();
    expect(repo.findReturnByRequestId).not.toHaveBeenCalled();
    nothingWritten();
  });
});

describe("purchaseReturnService.save: repeats", () => {
  it("returns the return already made for a repeated requestId and writes nothing", async () => {
    repo.findReturnByRequestId.mockResolvedValue(returnRow());
    const result = await purchaseReturnService.save(admin, input());
    expect(result).toEqual({ id: RETURN_ID, returnNo: "DN0000070", totalAmount: "34.00", lineCount: 1, replay: true });
    expect(repo.getReceiptForReturn).not.toHaveBeenCalled();
    expect(repo.lockReceipt).not.toHaveBeenCalled();
    expect(repo.getReceiptLinesForReturn).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("returns the return a racing click made when the request key's unique index refuses this one (looked up outside the transaction)", async () => {
    repo.insertReturn.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    repo.findReturnByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(returnRow());
    expect(await purchaseReturnService.save(admin, input())).toEqual({ id: RETURN_ID, returnNo: "DN0000070", totalAmount: "34.00", lineCount: 1, replay: true });
    expect(repo.findReturnByRequestId).toHaveBeenLastCalledWith(1, REQUEST);
    // The one insert the unique index refused (rolled back); nothing after it.
    expect(repo.insertReturn).toHaveBeenCalledTimes(1);
    expect(repo.insertReturnLine).not.toHaveBeenCalled();
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a duplicate key with nothing under the request key is a 409", async () => {
    repo.insertReturn.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(purchaseReturnService.save(admin, input())).rejects.toMatchObject({ status: 409 });
  });

  it("a double submit that waited on the receipt lock and found the quantity gone (400) returns the return its twin made", async () => {
    // Inside the transaction the request key is not yet visible (snapshot), the twin's return is (FOR SHARE): over-return -> 400.
    credited.set(101, { returnedQuantity: 10, creditQuantity: 8, taxable: "80.00", cgst: "4.80", sgst: "4.80", igst: "0.00" });
    repo.findReturnByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(returnRow());
    expect(await purchaseReturnService.save(admin, input())).toMatchObject({ id: RETURN_ID, replay: true });
    expect(repo.findReturnByRequestId).toHaveBeenCalledTimes(2);
    expect(repo.findReturnByRequestId).toHaveBeenLastCalledWith(1, REQUEST);
    noDocumentWritten();
  });

  it("the same on a 409 refusal inside the transaction", async () => {
    numberingService.issue.mockRejectedValue(errors.conflict("Number series busy."));
    repo.findReturnByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(returnRow());
    expect(await purchaseReturnService.save(admin, input())).toMatchObject({ id: RETURN_ID, replay: true });
    noDocumentWritten();
  });

  it("a 400 refusal with no return under the request key is still the refusal", async () => {
    onHand[9] = 1;
    await expect(purchaseReturnService.save(admin, input())).rejects.toMatchObject({ status: 400 });
    expect(repo.findReturnByRequestId).toHaveBeenCalledTimes(2);
  });

  it("a 404 (receipt not found) does not look the request key up again", async () => {
    repo.getReceiptForReturn.mockResolvedValue(null);
    await expect(purchaseReturnService.save(admin, input())).rejects.toMatchObject({ status: 404 });
    expect(repo.findReturnByRequestId).toHaveBeenCalledTimes(1);
  });
});
