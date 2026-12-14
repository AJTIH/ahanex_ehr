import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The goods receipt service with its repositories mocked. stockService is the real one (over a mocked stock repository), so the stock side of a
// receipt (quantity + free quantity, the same-batch rule) is exercised as it runs.

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listSuppliers: vi.fn(), listItems: vi.fn(), getSupplier: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/store-map/services/storeMapService", () => ({ storeMapService: { resolveDepartment: vi.fn() } }));
vi.mock("@/features/store-map/repositories/storeMapRepository", () => ({ listModuleStores: vi.fn() }));
vi.mock("@/features/gst-rate/services/gstRateService", () => ({ gstRateService: { assertUsable: vi.fn(), optionsFor: vi.fn() } }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({
  getBatchByNoForUpdate: vi.fn(),
  getBatchForUpdate: vi.fn(),
  insertBatch: vi.fn(),
  getStockForUpdate: vi.fn(),
  setStockQuantity: vi.fn(),
  insertLedger: vi.fn(),
}));
vi.mock("@/features/purchase/repositories/purchaseOrderRepository", () => ({
  getCampusTax: vi.fn(),
  getPo: vi.fn(),
  getPoForUpdate: vi.fn(),
  listPoLines: vi.fn(),
  getPoLinesForUpdate: vi.fn(),
  addReceivedQuantity: vi.fn(),
  markReceiptStatus: vi.fn(),
  listOpenPos: vi.fn(),
  lastCostsByItem: vi.fn(),
}));
vi.mock("@/features/purchase/repositories/goodsReceiptRepository", () => ({
  insertReceipt: vi.fn(),
  insertReceiptLine: vi.fn(),
  getReceipt: vi.fn(),
  findReceiptByRequestId: vi.fn(),
  listReceiptLines: vi.fn(),
  listReceipts: vi.fn(),
}));

const poRepo = await import("@/features/purchase/repositories/purchaseOrderRepository");
const grRepo = await import("@/features/purchase/repositories/goodsReceiptRepository");
const stock = await import("@/features/inventory/repositories/stockRepository");
const master = await import("@/features/inventory/repositories/masterRepository");
const { storeMapService } = await import("@/features/store-map/services/storeMapService");
const storeMapRepository = await import("@/features/store-map/repositories/storeMapRepository");
const { gstRateService } = await import("@/features/gst-rate/services/gstRateService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { errors } = await import("@/lib/errors");
const { goodsReceiptService } = await import("@/features/purchase/services/goodsReceiptService");
const { documentTotals, lineFigures } = await import("@/features/purchase/rules/purchase-rules");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const future = addDays(today, 200);
const admin = makeActor({ permissions: ["PUR.GRN.VIEW", "PUR.GRN.ADD", "PUR.GRN.PRINT"] });
const REQUEST = "22222222-2222-4222-8222-222222222222";
const PO_STORE = 7;
const DEFAULT_STORE = 7;

const supplier = { id: 3, campusId: 1, code: "SUP1", name: "Acme", stateCode: "32", gstin: "32AAAAA0000A1Z5", isActive: true };
const item = { id: 4, campusId: 1, code: "PARA", name: "Paracetamol", unit: "TAB", hsnCode: "30049099", trackExpiry: true, defaultGstRate: "12.00", isActive: true };
const po = (extra = {}) => ({ id: 5, campusId: 1, poNo: "PO0000005", poType: "REGULAR", status: "ISSUED", supplierId: 3, supplierCode: "SUP1", departmentId: PO_STORE, supplyType: "INTRA", ...extra });
const poLine = (extra = {}) => ({ id: 11, poId: 5, lineNo: 1, itemId: 4, hsnCode: "30049099", orderedQuantity: 10, receivedQuantity: 0, unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00", ...extra });
const grnLine = (extra = {}) => ({ poLineId: 11, itemId: 4, batchNo: "b1", expiryDate: future, quantity: 6, freeQuantity: 0, unitCost: "10", discountPercent: "0", gstRate: "12", mrp: "15", ...extra });
const poInput = (extra = {}) => ({ receiptType: "PO", poId: 5, supplierId: 3, supplierInvoiceNo: "INV-1", invoiceDate: today, departmentId: null, notes: null, lines: [grnLine()], requestId: REQUEST, ...extra });
const directInput = (extra = {}) => poInput({ receiptType: "DIRECT", poId: null, lines: [grnLine({ poLineId: null })], ...extra });
const receiptRow = (extra = {}) => ({ id: 60, campusId: 1, receiptNo: "GR0000060", receiptType: "PO", poId: 5, poStatus: "PARTLY_RECEIVED", totalAmount: "67.00", lineCount: 1, supplierName: "Acme", supplierCode: "SUP1", supplierGstin: "32AAAAA0000A1Z5", supplierStateCode: "32", supplyType: "INTRA", cgstTotal: "3.60", sgstTotal: "3.60", igstTotal: "0.00", discountTotal: "0.00", taxableTotal: "60.00", roundOff: "-0.20", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  storeMapService.resolveDepartment.mockImplementation(async (_conn, _actor, _module, requested) => requested ?? DEFAULT_STORE);
  storeMapRepository.listModuleStores.mockResolvedValue([{ departmentId: 7, departmentName: "Main store", isDefault: true, usable: true }]);
  master.getSupplier.mockResolvedValue(supplier);
  master.getItem.mockResolvedValue(item);
  master.listSuppliers.mockResolvedValue([supplier]);
  master.listItems.mockResolvedValue([item]);
  gstRateService.assertUsable.mockResolvedValue();
  gstRateService.optionsFor.mockResolvedValue([{ id: 1, rate: "12.00" }]);
  poRepo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: "32", gstin: "32BBBBB0000B1Z5" });
  poRepo.getPo.mockResolvedValue(po());
  poRepo.getPoForUpdate.mockResolvedValue(po());
  poRepo.listPoLines.mockResolvedValue([poLine({ receivedQuantity: 4 })]);
  poRepo.getPoLinesForUpdate.mockResolvedValue([poLine()]);
  poRepo.addReceivedQuantity.mockResolvedValue(true);
  poRepo.listOpenPos.mockResolvedValue([{ id: 5, poNo: "PO0000005", supplierName: "Acme", departmentName: "Main store", outstanding: 10 }]);
  poRepo.lastCostsByItem.mockResolvedValue(new Map([[4, "9.50"]]));
  grRepo.findReceiptByRequestId.mockResolvedValue(null);
  grRepo.insertReceipt.mockResolvedValue(60);
  grRepo.getReceipt.mockResolvedValue(receiptRow());
  grRepo.listReceiptLines.mockResolvedValue([]);
  grRepo.listReceipts.mockResolvedValue({ rows: [], total: 0 });
  stock.getBatchByNoForUpdate.mockResolvedValue(null);
  stock.insertBatch.mockResolvedValue(9);
  stock.getStockForUpdate.mockResolvedValue(0);
  numberingService.issue.mockResolvedValue({ number: 60, formatted: "GR0000060" });
});

const nothingWritten = () => {
  expect(numberingService.issue).not.toHaveBeenCalled();
  expect(grRepo.insertReceipt).not.toHaveBeenCalled();
  expect(grRepo.insertReceiptLine).not.toHaveBeenCalled();
  expect(stock.insertBatch).not.toHaveBeenCalled();
  expect(stock.setStockQuantity).not.toHaveBeenCalled();
  expect(stock.insertLedger).not.toHaveBeenCalled();
  expect(poRepo.addReceivedQuantity).not.toHaveBeenCalled();
  expect(poRepo.markReceiptStatus).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

authorizationCases({ name: "goodsReceiptService.formOptions", right: "PUR.GRN.ADD", call: (a) => goodsReceiptService.formOptions(a), untouched: () => expect(poRepo.listOpenPos).not.toHaveBeenCalled() });
authorizationCases({ name: "goodsReceiptService.orderForReceipt", right: "PUR.GRN.ADD", call: (a) => goodsReceiptService.orderForReceipt(a, 5), untouched: () => expect(poRepo.getPo).not.toHaveBeenCalled() });
authorizationCases({ name: "goodsReceiptService.listRecent", right: "PUR.GRN.VIEW", call: (a) => goodsReceiptService.listRecent(a, {}), untouched: () => expect(grRepo.listReceipts).not.toHaveBeenCalled() });
authorizationCases({ name: "goodsReceiptService.get", right: "PUR.GRN.VIEW", call: (a) => goodsReceiptService.get(a, 60), untouched: () => expect(grRepo.getReceipt).not.toHaveBeenCalled() });
authorizationCases({ name: "goodsReceiptService.document", right: "PUR.GRN.PRINT", call: (a) => goodsReceiptService.document(a, 60), untouched: () => expect(grRepo.getReceipt).not.toHaveBeenCalled() });
authorizationCases({ name: "goodsReceiptService.receive", right: "PUR.GRN.ADD", call: (a) => goodsReceiptService.receive(a, poInput()), untouched: nothingWritten });

describe("goodsReceiptService: the old inventory rights no longer open it", () => {
  it("refuses a user who holds only INV.RECEIPT.ADD / VIEW", async () => {
    const old = makeActor({ permissions: ["INV.RECEIPT.ACCESS", "INV.RECEIPT.VIEW", "INV.RECEIPT.ADD"] });
    await expect(goodsReceiptService.receive(old, poInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(goodsReceiptService.listRecent(old, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    nothingWritten();
  });
});

describe("goodsReceiptService.formOptions", () => {
  it("offers the PO screen's options plus the open orders", async () => {
    const options = await goodsReceiptService.formOptions(admin);
    expect(options.stores).toEqual([{ id: 7, name: "Main store", isDefault: true }]);
    expect(options.items[0]).toMatchObject({ id: 4, trackExpiry: true, lastCost: "9.50" });
    expect(options.openOrders).toEqual([expect.objectContaining({ id: 5, poNo: "PO0000005", outstanding: 10 })]);
    expect(poRepo.listOpenPos).toHaveBeenCalledWith(1);
  });
});

describe("goodsReceiptService.orderForReceipt", () => {
  it("returns the PO with each line's outstanding quantity", async () => {
    const { po: order, lines } = await goodsReceiptService.orderForReceipt(admin, 5);
    expect(order.id).toBe(5);
    expect(lines[0]).toMatchObject({ orderedQuantity: 10, receivedQuantity: 4, outstanding: 6 });
  });

  it.each(["DRAFT", "CANCELLED", "CLOSED"])("refuses a %s order (409)", async (status) => {
    poRepo.getPo.mockResolvedValue(po({ status }));
    await expect(goodsReceiptService.orderForReceipt(admin, 5)).rejects.toMatchObject({ status: 409 });
  });

  it("is a 404 for another campus's order", async () => {
    poRepo.getPo.mockResolvedValue(po({ campusId: 2 }));
    await expect(goodsReceiptService.orderForReceipt(admin, 5)).rejects.toMatchObject({ code: "PURCHASE_ORDER_NOT_FOUND", status: 404 });
  });
});

describe("goodsReceiptService.listRecent / get", () => {
  it("is bounded to the last 30 days by default, a page at a time", async () => {
    const result = await goodsReceiptService.listRecent(admin, {});
    const args = grRepo.listReceipts.mock.calls[0][1];
    expect(args).toMatchObject({ from: addDays(today, -30), to: today, offset: 0 });
    expect(args.limit).toBeGreaterThan(0);
    expect(result).toMatchObject({ page: 1, total: 0 });
  });

  it("refuses a range that ends before it starts", async () => {
    await expect(goodsReceiptService.listRecent(admin, { from: "2026-12-02", to: "2026-12-01" })).rejects.toThrow(/after the end/);
  });

  it("is a 404 for a receipt of another campus", async () => {
    grRepo.getReceipt.mockResolvedValue(receiptRow({ campusId: 2 }));
    await expect(goodsReceiptService.get(admin, 60)).rejects.toMatchObject({ code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
  });

  it("prints with both GSTINs and the tax split, and audits the print", async () => {
    const doc = await goodsReceiptService.document(admin, 60);
    expect(doc.supplier.gstin).toBe("32AAAAA0000A1Z5");
    expect(doc.clinic.gstin).toBe("32BBBBB0000B1Z5");
    expect(doc.tax).toMatchObject({ supplyType: "INTRA", cgst: "3.60", sgst: "3.60" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "GOODS_RECEIPT_PRINTED", entityId: 60 }), TX);
  });
});

describe("goodsReceiptService.receive against a purchase order", () => {
  it("locks the PO row, then its lines; issues a GOODS_RECEIPT number; writes header, line, stock and the PO; audits with the PO", async () => {
    const result = await goodsReceiptService.receive(admin, poInput());
    expect(result).toEqual({ id: 60, receiptNo: "GR0000060", totalAmount: "67.00", lineCount: 1, poStatus: "PARTLY_RECEIVED" });
    expect(poRepo.getPoForUpdate).toHaveBeenCalledWith(5, TX);
    expect(poRepo.getPoLinesForUpdate).toHaveBeenCalledWith(5, TX);
    expect(poRepo.getPoForUpdate.mock.invocationCallOrder[0]).toBeLessThan(poRepo.getPoLinesForUpdate.mock.invocationCallOrder[0]);
    expect(poRepo.getPoLinesForUpdate.mock.invocationCallOrder[0]).toBeLessThan(numberingService.issue.mock.invocationCallOrder[0]);
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "GOODS_RECEIPT" });
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(TX, admin, "PURCHASE", PO_STORE);
    expect(grRepo.insertReceipt).toHaveBeenCalledWith(expect.objectContaining({ receiptType: "PO", poId: 5, departmentId: PO_STORE, supplierId: 3, requestId: REQUEST, receiptDate: today }), TX);
    expect(grRepo.insertReceiptLine).toHaveBeenCalledWith(expect.objectContaining({ receiptId: 60, lineNo: 1, poLineId: 11, batchId: 9, quantity: 6, freeQuantity: 0, hsnCode: "30049099" }), TX);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: PO_STORE, batchId: 9, quantity: 6 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ movementType: "RECEIPT", sourceType: "PURCHASE_RECEIPT", sourceId: 60, quantity: 6 }), TX);
    expect(poRepo.addReceivedQuantity).toHaveBeenCalledWith(11, 6, TX);
    expect(poRepo.markReceiptStatus).toHaveBeenCalledWith(5, "PARTLY_RECEIVED", admin.id, null, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "STOCK_RECEIVED", entityType: "purchase_receipts", entityId: 60, newValues: expect.objectContaining({ poId: 5, poStatus: "PARTLY_RECEIVED" }) }),
      TX,
    );
  });

  it("closes the PO when every line is received in full (with who / when / why)", async () => {
    const result = await goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 10 })] }));
    expect(result.poStatus).toBe("CLOSED");
    expect(poRepo.markReceiptStatus).toHaveBeenCalledWith(5, "CLOSED", admin.id, "All ordered goods received.", TX);
  });

  it("closes a partly received PO with the rest, and leaves it PARTLY_RECEIVED while another line is still open", async () => {
    poRepo.getPoForUpdate.mockResolvedValue(po({ status: "PARTLY_RECEIVED" }));
    poRepo.getPoLinesForUpdate.mockResolvedValue([poLine({ receivedQuantity: 6 })]);
    expect((await goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 4 })] }))).poStatus).toBe("CLOSED");

    poRepo.getPoLinesForUpdate.mockResolvedValue([poLine(), poLine({ id: 12, lineNo: 2, orderedQuantity: 5 })]);
    expect((await goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 10 })] }))).poStatus).toBe("PARTLY_RECEIVED");
  });

  it("adds the free quantity to stock but not to the PO's received quantity, and does not bill it", async () => {
    await goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 6, freeQuantity: 2 })] }));
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: PO_STORE, batchId: 9, quantity: 8 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ quantity: 8, balanceAfter: 8 }), TX);
    expect(poRepo.addReceivedQuantity).toHaveBeenCalledWith(11, 6, TX);
    const stored = grRepo.insertReceiptLine.mock.calls[0][0];
    expect(stored).toMatchObject({ quantity: 6, freeQuantity: 2, taxableAmount: "60.00", lineAmount: "60.00" });
  });

  it("lets free quantity take a line past the ordered quantity (only billed quantity counts)", async () => {
    const result = await goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 10, freeQuantity: 5 })] }));
    expect(result.poStatus).toBe("CLOSED");
    expect(stock.setStockQuantity).toHaveBeenCalledWith(expect.objectContaining({ quantity: 15 }), TX);
  });

  it.each(["DRAFT", "CANCELLED", "CLOSED"])("refuses a %s PO (409) and writes nothing", async (status) => {
    poRepo.getPoForUpdate.mockResolvedValue(po({ status }));
    await expect(goodsReceiptService.receive(admin, poInput())).rejects.toMatchObject({ status: 409 });
    nothingWritten();
  });

  it("is a 404 for another campus's PO", async () => {
    poRepo.getPoForUpdate.mockResolvedValue(po({ campusId: 2 }));
    await expect(goodsReceiptService.receive(admin, poInput())).rejects.toMatchObject({ code: "PURCHASE_ORDER_NOT_FOUND" });
    nothingWritten();
  });

  it("refuses a quantity above what is still to receive, naming the item", async () => {
    poRepo.getPoLinesForUpdate.mockResolvedValue([poLine({ receivedQuantity: 6 })]);
    await expect(goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 6 })] }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^Paracetamol: only 4 TAB/) });
    nothingWritten();
  });

  it("counts two batches of one PO line together against what is still to receive", async () => {
    const lines = [grnLine({ quantity: 6 }), grnLine({ batchNo: "b2", quantity: 5 })];
    await expect(goodsReceiptService.receive(admin, poInput({ lines }))).rejects.toThrow(/only 10 TAB/);
    nothingWritten();
  });

  it("refuses a PO line of another PO", async () => {
    await expect(goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ poLineId: 99 })] }))).rejects.toThrow(/not a line of this purchase order/);
    await expect(goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ poLineId: null })] }))).rejects.toThrow(/not a line of this purchase order/);
    nothingWritten();
  });

  it("refuses an item that is not the PO line's item", async () => {
    master.getItem.mockResolvedValue({ ...item, id: 8, name: "Ibuprofen" });
    await expect(goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ itemId: 8 })] }))).rejects.toThrow(/Ibuprofen is not the item/);
    nothingWritten();
  });

  it("refuses a store other than the PO's", async () => {
    await expect(goodsReceiptService.receive(admin, poInput({ departmentId: 8 }))).rejects.toThrow(/its own store/);
    nothingWritten();
    // Naming the PO's own store is fine.
    await goodsReceiptService.receive(admin, poInput({ departmentId: PO_STORE }));
    expect(grRepo.insertReceipt).toHaveBeenCalledWith(expect.objectContaining({ departmentId: PO_STORE }), TX);
  });

  it("refuses a supplier other than the PO's", async () => {
    await expect(goodsReceiptService.receive(admin, poInput({ supplierId: 9 }))).rejects.toThrow(/purchase order's supplier/);
    nothingWritten();
  });

  it("refuses when the received quantity could not be added (a concurrent receipt got there first)", async () => {
    poRepo.addReceivedQuantity.mockResolvedValue(false);
    await expect(goodsReceiptService.receive(admin, poInput())).rejects.toMatchObject({ status: 409 });
    expect(poRepo.markReceiptStatus).not.toHaveBeenCalled();
  });
});

describe("goodsReceiptService.receive direct", () => {
  it("receives into the store mapped to Purchase, without a PO", async () => {
    const result = await goodsReceiptService.receive(admin, directInput());
    expect(result.poStatus).toBeNull();
    expect(storeMapService.resolveDepartment).toHaveBeenCalledWith(TX, admin, "PURCHASE", null);
    expect(poRepo.getPoForUpdate).not.toHaveBeenCalled();
    expect(grRepo.insertReceipt).toHaveBeenCalledWith(expect.objectContaining({ receiptType: "DIRECT", poId: null, departmentId: DEFAULT_STORE }), TX);
    expect(poRepo.addReceivedQuantity).not.toHaveBeenCalled();
    expect(poRepo.markReceiptStatus).not.toHaveBeenCalled();
  });

  it("refuses with 409 and writes nothing when no store is mapped to Purchase", async () => {
    storeMapService.resolveDepartment.mockRejectedValue(errors.conflict("No store is mapped to Purchase."));
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toMatchObject({ status: 409 });
    nothingWritten();
  });

  it("refuses a PO line on a direct receipt", async () => {
    await expect(goodsReceiptService.receive(admin, directInput({ lines: [grnLine({ poLineId: 11 })] }))).rejects.toThrow(/direct receipt has no purchase order lines/);
    nothingWritten();
  });
});

describe("goodsReceiptService.receive: figures", () => {
  const paise = (v) => Math.round(Number(v) * 100);
  const reconciles = (h) => expect(paise(h.taxableTotal) + paise(h.cgstTotal) + paise(h.sgstTotal) + paise(h.igstTotal) + paise(h.roundOff)).toBe(paise(h.totalAmount));

  it.each([
    ["INTRA", "32"],
    ["INTER", "33"],
  ])("writes the rules' figures for an %s supply", async (supply, supplierState) => {
    master.getSupplier.mockResolvedValue({ ...supplier, stateCode: supplierState });
    const lines = [grnLine({ quantity: 3, unitCost: "12.35", discountPercent: "2.5", gstRate: "12" }), grnLine({ batchNo: "b2", quantity: 3, unitCost: "7.05", gstRate: "5" })];
    await goodsReceiptService.receive(admin, poInput({ lines }));
    const figures = [
      lineFigures({ quantity: 3, unitCost: "12.35", discountPercent: "2.50", gstRate: "12.00", supply }),
      lineFigures({ quantity: 3, unitCost: "7.05", discountPercent: "0.00", gstRate: "5.00", supply }),
    ];
    const totals = documentTotals(figures);
    const header = grRepo.insertReceipt.mock.calls[0][0];
    expect(header).toMatchObject({ supplyType: supply, discountTotal: totals.discountTotal, taxableTotal: totals.taxableTotal, cgstTotal: totals.cgstTotal, sgstTotal: totals.sgstTotal, igstTotal: totals.igstTotal, roundOff: totals.roundOff, totalAmount: totals.totalAmount });
    reconciles(header);
    const stored = grRepo.insertReceiptLine.mock.calls.map((c) => c[0]).sort((a, b) => a.lineNo - b.lineNo);
    stored.forEach((l, i) => {
      expect(l).toMatchObject({ taxableAmount: figures[i].taxable, cgstAmount: figures[i].cgst, sgstAmount: figures[i].sgst, igstAmount: figures[i].igst, lineTotal: figures[i].lineTotal, lineAmount: figures[i].gross });
      expect(paise(l.taxableAmount) + paise(l.cgstAmount) + paise(l.sgstAmount) + paise(l.igstAmount)).toBe(paise(l.lineTotal));
    });
    if (supply === "INTER") expect(header).toMatchObject({ cgstTotal: "0.00", sgstTotal: "0.00" });
    else expect(header.igstTotal).toBe("0.00");
  });

  it("splits an odd tax paisa to SGST and the header still reconciles", async () => {
    await goodsReceiptService.receive(admin, directInput({ lines: [grnLine({ poLineId: null, quantity: 1, unitCost: "0.05", gstRate: "12" })] }));
    expect(grRepo.insertReceiptLine.mock.calls[0][0]).toMatchObject({ cgstAmount: "0.00", sgstAmount: "0.01", lineTotal: "0.06" });
    reconciles(grRepo.insertReceipt.mock.calls[0][0]);
  });

  it.each([
    ["the clinic", () => poRepo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: null, gstin: null })],
    ["the supplier", () => master.getSupplier.mockResolvedValue({ ...supplier, stateCode: "" })],
  ])("refuses, and writes nothing, when the state of %s is missing", async (_who, setup) => {
    setup();
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toMatchObject({ status: 400, message: "Set the clinic state and the supplier's state first." });
    nothingWritten();
  });
});

describe("goodsReceiptService.receive: batch, item, supplier and invoice rules", () => {
  it("refuses an expired batch, one that expires today and a missing expiry for an item that tracks it", async () => {
    await expect(goodsReceiptService.receive(admin, directInput({ lines: [grnLine({ poLineId: null, expiryDate: addDays(today, -1) })] }))).rejects.toThrow(/expired/);
    await expect(goodsReceiptService.receive(admin, directInput({ lines: [grnLine({ poLineId: null, expiryDate: today })] }))).rejects.toThrow(/expired/);
    await expect(goodsReceiptService.receive(admin, directInput({ lines: [grnLine({ poLineId: null, expiryDate: null })] }))).rejects.toThrow(/expiry date/);
    nothingWritten();
  });

  it("accepts a no-expiry item without a date", async () => {
    master.getItem.mockResolvedValue({ ...item, trackExpiry: false });
    await goodsReceiptService.receive(admin, directInput({ lines: [grnLine({ poLineId: null, expiryDate: null })] }));
    expect(stock.insertBatch).toHaveBeenCalledWith(expect.objectContaining({ expiryDate: null }), TX);
  });

  it("refuses the same batch number with a different cost (the existing same-batch rule)", async () => {
    stock.getBatchByNoForUpdate.mockResolvedValue({ id: 9, campusId: 1, itemId: 4, batchNo: "B1", expiryDate: future, unitCost: "9.00", mrp: "15.00", gstRate: "12.00" });
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toThrow(/Use a new batch number/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
  });

  it("adds to an existing batch with the same identity", async () => {
    stock.getBatchByNoForUpdate.mockResolvedValue({ id: 9, campusId: 1, itemId: 4, batchNo: "B1", expiryDate: future, unitCost: "10.00", mrp: "15.00", gstRate: "12.00" });
    stock.getStockForUpdate.mockResolvedValue(40);
    await goodsReceiptService.receive(admin, directInput());
    expect(stock.insertBatch).not.toHaveBeenCalled();
    expect(stock.setStockQuantity).toHaveBeenCalledWith(expect.objectContaining({ quantity: 46 }), TX);
  });

  it("refuses a future invoice date, an inactive supplier, a supplier of another campus and an inactive item", async () => {
    await expect(goodsReceiptService.receive(admin, directInput({ invoiceDate: addDays(today, 1) }))).rejects.toThrow(/future/);
    master.getSupplier.mockResolvedValue({ ...supplier, isActive: false });
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toThrow(/in use/);
    master.getSupplier.mockResolvedValue({ ...supplier, campusId: 2 });
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toThrow(/exists/);
    master.getSupplier.mockResolvedValue(supplier);
    master.getItem.mockResolvedValue({ ...item, isActive: false });
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toThrow(/no longer in use/);
    nothingWritten();
  });

  it("refuses a retired GST rate before any number is issued", async () => {
    gstRateService.assertUsable.mockRejectedValue(Object.assign(new Error("GST 12% is not an active rate in the GST rates master. Choose another rate."), { status: 400 }));
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toMatchObject({ status: 400 });
    nothingWritten();
  });
});

describe("goodsReceiptService.receive: repeats", () => {
  it("returns the receipt already made for a repeated requestId and writes nothing", async () => {
    grRepo.findReceiptByRequestId.mockResolvedValue(receiptRow());
    const result = await goodsReceiptService.receive(admin, poInput());
    expect(result).toEqual({ id: 60, receiptNo: "GR0000060", totalAmount: "67.00", lineCount: 1, poStatus: "PARTLY_RECEIVED", replay: true });
    expect(poRepo.getPoForUpdate).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("returns the receipt a racing click made when the request key's unique index refuses this one", async () => {
    grRepo.insertReceipt.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    grRepo.findReceiptByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(receiptRow());
    expect(await goodsReceiptService.receive(admin, poInput())).toMatchObject({ id: 60, replay: true });
  });

  it("fix round 1: a double submit that waited on the PO and then found it closed returns the receipt its twin made", async () => {
    // Inside the transaction the request key is not yet visible (snapshot) and the PO is already CLOSED by the twin; afterwards it is found.
    poRepo.getPoForUpdate.mockResolvedValue(po({ status: "CLOSED" }));
    grRepo.findReceiptByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(receiptRow({ poStatus: "CLOSED" }));
    expect(await goodsReceiptService.receive(admin, poInput({ lines: [grnLine({ quantity: 10 })] }))).toEqual({ id: 60, receiptNo: "GR0000060", totalAmount: "67.00", lineCount: 1, poStatus: "CLOSED", replay: true });
    expect(grRepo.findReceiptByRequestId).toHaveBeenLastCalledWith(1, REQUEST);
    nothingWritten();
  });

  it("fix round 1: the same for an over-receipt refusal (the twin received the quantity first)", async () => {
    poRepo.getPoLinesForUpdate.mockResolvedValue([poLine({ receivedQuantity: 6 })]);
    grRepo.findReceiptByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(receiptRow());
    expect(await goodsReceiptService.receive(admin, poInput())).toMatchObject({ id: 60, replay: true });
    nothingWritten();
  });

  it("fix round 1: a PO refusal with no receipt under the request key is still the refusal", async () => {
    poRepo.getPoForUpdate.mockResolvedValue(po({ status: "CLOSED" }));
    await expect(goodsReceiptService.receive(admin, poInput())).rejects.toMatchObject({ status: 409 });
    expect(grRepo.findReceiptByRequestId).toHaveBeenCalledTimes(2);
  });

  it("fix round 1: a direct receipt's refusal does not look the request key up again", async () => {
    storeMapService.resolveDepartment.mockRejectedValue(errors.conflict("No store is mapped to Purchase."));
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toMatchObject({ status: 409 });
    expect(grRepo.findReceiptByRequestId).toHaveBeenCalledTimes(1);
  });

  it("turns a repeated supplier invoice into a 409", async () => {
    grRepo.insertReceipt.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(goodsReceiptService.receive(admin, directInput())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/^This supplier invoice has already been received/) });
  });
});
