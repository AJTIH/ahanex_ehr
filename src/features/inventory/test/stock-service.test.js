import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn(), getItem: vi.fn(), getSupplier: vi.fn(), listSuppliers: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({
  listStockedBatches: vi.fn(),
  getBatchByNoForUpdate: vi.fn(),
  getBatchForUpdate: vi.fn(),
  insertBatch: vi.fn(),
  setBatchQuantity: vi.fn(),
  insertLedger: vi.fn(),
  insertAdjustment: vi.fn(),
  listLedger: vi.fn(),
  insertReceipt: vi.fn(),
  insertReceiptLine: vi.fn(),
  listReceipts: vi.fn(),
  getStockableDepartment: vi.fn(),
  addDepartmentStock: vi.fn(),
  insertDepartmentLedger: vi.fn(),
  listStockableDepartments: vi.fn(),
  listDepartmentStock: vi.fn(),
  departmentHoldsStock: vi.fn(),
}));

const numbering = await import("@/features/numbering-series/services/numberingService");
const masters = await import("@/features/inventory/repositories/masterRepository");
const stock = await import("@/features/inventory/repositories/stockRepository");
const { auditService } = await import("@/services/auditService");
const { receiptService } = await import("@/features/inventory/services/receiptService");
const { stockService } = await import("@/features/inventory/services/stockService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const future = addDays(today, 200);
const manager = makeActor({ permissions: ["INV.STOCK.VIEW", "INV.RECEIPT.VIEW", "INV.RECEIPT.ADD", "INV.ISSUE.ADD", "INV.ADJUST.ADD"] });
const issuer = makeActor({ permissions: ["INV.ISSUE.ADD"] });

const item = { id: 1, campusId: 1, code: "PARA500", name: "Paracetamol 500 mg", unit: "TAB", trackExpiry: true, isActive: true };
const supplier = { id: 2, campusId: 1, code: "MEDCO", name: "MedCo", isActive: true };
const receipt = (extra = {}) => ({ supplierId: 2, supplierInvoiceNo: "INV-77", invoiceDate: today, lines: [{ itemId: 1, batchNo: "b1", expiryDate: future, quantity: 100, unitCost: "2.50", mrp: "4" }], ...extra });
const batch = (extra = {}) => ({ id: 9, campusId: 1, itemId: 1, itemCode: "PARA500", itemName: "Paracetamol 500 mg", unit: "TAB", batchNo: "B1", expiryDate: future, unitCost: "2.50", mrp: "4.00", qtyOnHand: 100, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  masters.getItem.mockResolvedValue(item);
  masters.getSupplier.mockResolvedValue(supplier);
  numbering.numberingService.issue.mockResolvedValue({ number: 1, formatted: "GR0000001" });
  stock.insertReceipt.mockResolvedValue(60);
  stock.insertBatch.mockResolvedValue(9);
  stock.getBatchByNoForUpdate.mockResolvedValue(null);
  stock.getBatchForUpdate.mockResolvedValue(batch());
  stock.insertAdjustment.mockResolvedValue(70);
});

authorizationCases({ name: "receiptService.receive", right: "INV.RECEIPT.ADD", call: (a) => receiptService.receive(a, receipt()), untouched: () => expect(stock.insertReceipt).not.toHaveBeenCalled() });
authorizationCases({ name: "stockService.overview", right: "INV.STOCK.VIEW", call: (a) => { masters.listItems.mockResolvedValue([]); stock.listStockedBatches.mockResolvedValue([]); return stockService.overview(a); }, untouched: () => expect(stock.listStockedBatches).not.toHaveBeenCalled() });
authorizationCases({ name: "stockService.ledger", right: "INV.STOCK.VIEW", call: (a) => stockService.ledger(a, {}), untouched: () => expect(stock.listLedger).not.toHaveBeenCalled() });

describe("receiptService.receive", () => {
  it("receives into a new batch: receipt number, receipt, line, batch and ledger row, audited, all in one transaction", async () => {
    expect(await receiptService.receive(manager, receipt())).toEqual({ id: 60, receiptNo: "GR0000001", totalAmount: "250.00", lineCount: 1 });
    expect(numbering.numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "GOODS_RECEIPT" });
    expect(stock.insertBatch).toHaveBeenCalledWith(expect.objectContaining({ itemId: 1, batchNo: "B1", expiryDate: future, unitCost: "2.50", mrp: "4.00", qtyOnHand: 100 }), TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ batchId: 9, movementType: "RECEIPT", quantity: 100, balanceAfter: 100, sourceType: "PURCHASE_RECEIPT", sourceId: 60 }), TX);
    expect(stock.insertReceiptLine).toHaveBeenCalledWith(expect.objectContaining({ receiptId: 60, batchId: 9, lineAmount: "250.00" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "STOCK_RECEIVED", entityId: 60 }), TX);
  });

  it("adds to a batch that exists with the same expiry, cost and MRP", async () => {
    stock.getBatchByNoForUpdate.mockResolvedValue(batch({ qtyOnHand: 40 }));
    await receiptService.receive(manager, receipt());
    expect(stock.setBatchQuantity).toHaveBeenCalledWith(9, 140, TX);
    expect(stock.insertBatch).not.toHaveBeenCalled();
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ balanceAfter: 140 }), TX);
  });

  it("refuses an existing batch number that has a different expiry, cost or MRP", async () => {
    for (const patch of [{ expiryDate: addDays(future, 1) }, { unitCost: "2.60" }, { mrp: "5.00" }]) {
      stock.getBatchByNoForUpdate.mockResolvedValue(batch(patch));
      await expect(receiptService.receive(manager, receipt())).rejects.toThrow(/Use a new batch number/);
    }
    expect(stock.setBatchQuantity).not.toHaveBeenCalled();
  });

  it("refuses an item that tracks expiry without a date, a batch that has expired and one that expires today", async () => {
    await expect(receiptService.receive(manager, receipt({ lines: [{ ...receipt().lines[0], expiryDate: null }] }))).rejects.toThrow(/expiry date/);
    await expect(receiptService.receive(manager, receipt({ lines: [{ ...receipt().lines[0], expiryDate: addDays(today, -1) }] }))).rejects.toThrow(/expired/);
    await expect(receiptService.receive(manager, receipt({ lines: [{ ...receipt().lines[0], expiryDate: today }] }))).rejects.toThrow(/expired/);
    expect(stock.insertReceipt).not.toHaveBeenCalled();
  });

  it("accepts a no-expiry item without a date", async () => {
    masters.getItem.mockResolvedValue({ ...item, trackExpiry: false });
    await receiptService.receive(manager, receipt({ lines: [{ ...receipt().lines[0], expiryDate: null }] }));
    expect(stock.insertBatch).toHaveBeenCalledWith(expect.objectContaining({ expiryDate: null }), TX);
  });

  it("refuses a future invoice date, an inactive supplier, a supplier of another campus and an inactive item", async () => {
    await expect(receiptService.receive(manager, receipt({ invoiceDate: addDays(today, 1) }))).rejects.toThrow(/future/);
    masters.getSupplier.mockResolvedValue({ ...supplier, isActive: false });
    await expect(receiptService.receive(manager, receipt())).rejects.toThrow(/in use/);
    masters.getSupplier.mockResolvedValue({ ...supplier, campusId: 2 });
    await expect(receiptService.receive(manager, receipt())).rejects.toThrow(/exists/);
    masters.getSupplier.mockResolvedValue(supplier);
    masters.getItem.mockResolvedValue({ ...item, isActive: false });
    await expect(receiptService.receive(manager, receipt())).rejects.toThrow(/no longer in use/);
    expect(stock.insertReceipt).not.toHaveBeenCalled();
  });

  it("turns a repeated supplier invoice into a 409", async () => {
    stock.insertReceipt.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(receiptService.receive(manager, receipt())).rejects.toMatchObject({ status: 409 });
  });
});

describe("stockService.move to a department", () => {
  const issue = (extra = {}) => ({ batchId: 9, kind: "ISSUE", quantity: 30, reason: "For the ward", departmentId: 4, ...extra });

  it("takes the batch down and puts the same quantity into the department's own stock, with a ledger row on each side", async () => {
    stock.getStockableDepartment.mockResolvedValue({ id: 4, code: "DEP0004", name: "Ward" });
    stock.addDepartmentStock.mockResolvedValue(30);
    await stockService.move(manager, issue());
    expect(stock.setBatchQuantity).toHaveBeenCalledWith(9, 70, TX);
    expect(stock.addDepartmentStock).toHaveBeenCalledWith({ campusId: 1, departmentId: 4, batchId: 9, quantity: 30 }, TX);
    expect(stock.insertDepartmentLedger).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 4, movementType: "TRANSFER_IN", quantity: 30, balanceAfter: 30, sourceType: "STOCK_ADJUSTMENT" }), TX);
  });

  it("refuses a department that is not stockable, and a department on anything but an issue", async () => {
    stock.getStockableDepartment.mockResolvedValue(null);
    await expect(stockService.move(manager, issue())).rejects.toThrow(/stockable department/);
    await expect(stockService.move(manager, issue({ kind: "INCREASE" }))).rejects.toThrow(/Only an issue/);
    expect(stock.addDepartmentStock).not.toHaveBeenCalled();
  });

  it("does not touch department stock for an ordinary issue", async () => {
    await stockService.move(manager, { batchId: 9, kind: "ISSUE", quantity: 30, reason: "Used in dressing room" });
    expect(stock.addDepartmentStock).not.toHaveBeenCalled();
  });
});

describe("stockService.move", () => {
  const move = (extra = {}) => ({ batchId: 9, kind: "ISSUE", quantity: 30, reason: "Used in dressing room", ...extra });

  it("issues stock: batch down, adjustment and ledger row (signed), audited, in one transaction", async () => {
    expect(await stockService.move(manager, move())).toEqual({ adjustmentId: 70, balance: 70 });
    expect(stock.setBatchQuantity).toHaveBeenCalledWith(9, 70, TX);
    expect(stock.insertAdjustment).toHaveBeenCalledWith(expect.objectContaining({ kind: "ISSUE", quantity: 30, reason: "Used in dressing room", createdBy: manager.id }), TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ movementType: "ISSUE", quantity: -30, balanceAfter: 70, sourceType: "ADJUSTMENT", sourceId: 70 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "STOCK_ISSUE" }), TX);
  });

  it("adjusts up and down with the right ledger movement", async () => {
    expect(await stockService.move(manager, move({ kind: "INCREASE", quantity: 5 }))).toMatchObject({ balance: 105 });
    expect(stock.insertLedger).toHaveBeenLastCalledWith(expect.objectContaining({ movementType: "ADJUST_IN", quantity: 5 }), TX);
    expect(await stockService.move(manager, move({ kind: "DECREASE", quantity: 100 }))).toMatchObject({ balance: 0 });
    expect(stock.insertLedger).toHaveBeenLastCalledWith(expect.objectContaining({ movementType: "ADJUST_OUT", quantity: -100 }), TX);
  });

  it("never takes out more than the batch holds", async () => {
    await expect(stockService.move(manager, move({ quantity: 101 }))).rejects.toThrow(/Only 100/);
    expect(stock.setBatchQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });

  it("will not issue an expired batch but lets it be written off with Adjust down", async () => {
    stock.getBatchForUpdate.mockResolvedValue(batch({ expiryDate: addDays(today, -1) }));
    await expect(stockService.move(manager, move())).rejects.toThrow(/expired/);
    await expect(stockService.move(manager, move({ kind: "DECREASE" }))).resolves.toMatchObject({ balance: 70 });
  });

  it("has a separate right for issuing and for adjusting", async () => {
    await expect(stockService.move(issuer, move())).resolves.toBeDefined();
    await expect(stockService.move(issuer, move({ kind: "DECREASE" }))).rejects.toMatchObject({ status: 403 });
    await expect(stockService.move(issuer, move({ kind: "INCREASE" }))).rejects.toMatchObject({ status: 403 });
  });

  it("needs a reason, and treats a batch of another campus as not found", async () => {
    await expect(stockService.move(manager, move({ reason: " " }))).rejects.toThrow();
    stock.getBatchForUpdate.mockResolvedValue(batch({ campusId: 2 }));
    await expect(stockService.move(manager, move())).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
  });
});

describe("stockService.ledger", () => {
  it("defaults to the last 30 days and passes the item filter on", async () => {
    stock.listLedger.mockResolvedValue([]);
    const result = await stockService.ledger(manager, { itemId: "1" });
    expect(result.to).toBe(today);
    expect(result.from).toBe(addDays(today, -30));
    expect(stock.listLedger).toHaveBeenCalledWith(1, { itemId: 1, from: result.from, to: today });
  });

  it("ignores a junk filter and refuses a range that ends before it starts", async () => {
    stock.listLedger.mockResolvedValue([]);
    await stockService.ledger(manager, { itemId: "abc", from: "nonsense" });
    expect(stock.listLedger).toHaveBeenCalledWith(1, expect.objectContaining({ itemId: null }));
    await expect(stockService.ledger(manager, { from: "2026-12-02", to: "2026-12-01" })).rejects.toThrow(/after the end/);
  });
});

describe("stockService.overview", () => {
  it("marks batches by expiry, values them, and keeps an out-of-stock active item in the list", async () => {
    masters.listItems.mockResolvedValue([
      { id: 1, code: "PARA500", name: "Paracetamol", categoryName: "Tablets", unit: "TAB", reorderLevel: 200, isActive: true },
      { id: 2, code: "OLD", name: "Old item", categoryName: "Tablets", unit: "TAB", reorderLevel: 0, isActive: false },
    ]);
    stock.listStockedBatches.mockResolvedValue([batch({ expiryDate: addDays(today, 10) }), batch({ id: 10, batchNo: "B0", expiryDate: addDays(today, -5), qtyOnHand: 10 })]);
    const o = await stockService.overview(manager);
    expect(o.batches.map((b) => [b.batchNo, b.expiryState, b.value])).toEqual([["B1", "NEAR", "250.00"], ["B0", "EXPIRED", "25.00"]]);
    expect(o.items).toHaveLength(1); // the inactive item with no stock is hidden
    expect(o.items[0]).toMatchObject({ totalQty: 110, isLow: true });
  });
});
