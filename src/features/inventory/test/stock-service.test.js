import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The goods receipt itself (number, receipt, lines, PO quantities) is tested in purchase/test/goods-receipt-service.test.js; here only the stock
// side of a receipt (receiveBatch) and the other stock movements.

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn(), getItem: vi.fn(), getSupplier: vi.fn(), listSuppliers: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({
  listStockedBatches: vi.fn(),
  getBatchByNoForUpdate: vi.fn(),
  getBatchForUpdate: vi.fn(),
  insertBatch: vi.fn(),
  getStockForUpdate: vi.fn(),
  setStockQuantity: vi.fn(),
  insertLedger: vi.fn(),
  insertAdjustment: vi.fn(),
  listLedger: vi.fn(),
  getStockableDepartment: vi.fn(),
  listStockableDepartments: vi.fn(),
  departmentHoldsStock: vi.fn(),
}));

const masters = await import("@/features/inventory/repositories/masterRepository");
const stock = await import("@/features/inventory/repositories/stockRepository");
const { auditService } = await import("@/services/auditService");
const { stockService } = await import("@/features/inventory/services/stockService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const future = addDays(today, 200);
const manager = makeActor({ permissions: ["INV.STOCK.VIEW", "INV.ISSUE.ADD", "INV.ADJUST.ADD"] });
const issuer = makeActor({ permissions: ["INV.ISSUE.ADD"] });

const item = { id: 1, campusId: 1, code: "PARA500", name: "Paracetamol 500 mg", unit: "TAB", trackExpiry: true, isActive: true };
// A batch's identity, as the repository returns it (no quantity: that is per store, from getStockForUpdate).
const batch = (extra = {}) => ({ id: 9, campusId: 1, itemId: 1, itemCode: "PARA500", itemName: "Paracetamol 500 mg", unit: "TAB", batchNo: "B1", expiryDate: future, unitCost: "2.50", mrp: "4.00", gstRate: "0.00", ...extra });
// Stores: MAIN (2) holds 100 of batch 9, the ward store (4) holds 5 of it.
const MAIN = { id: 2, code: "MAIN", name: "Main store" };
const WARD = { id: 4, code: "WARD", name: "Ward store" };
const stores = new Map([
  [MAIN.id, MAIN],
  [WARD.id, WARD],
]);
const held = new Map([
  [`${MAIN.id}:9`, 100],
  [`${WARD.id}:9`, 5],
]);

beforeEach(() => {
  vi.clearAllMocks();
  masters.getItem.mockResolvedValue(item);
  stock.insertBatch.mockResolvedValue(9);
  stock.getBatchByNoForUpdate.mockResolvedValue(null);
  stock.getBatchForUpdate.mockResolvedValue(batch());
  stock.getStockForUpdate.mockImplementation(async ({ departmentId, batchId }) => held.get(`${departmentId}:${batchId}`) ?? 0);
  stock.getStockableDepartment.mockImplementation(async (campusId, id) => (campusId === 1 ? (stores.get(id) ?? null) : null));
  stock.insertAdjustment.mockResolvedValue(70);
});

authorizationCases({ name: "stockService.overview", right: "INV.STOCK.VIEW", call: (a) => { masters.listItems.mockResolvedValue([]); stock.listStockedBatches.mockResolvedValue([]); return stockService.overview(a); }, untouched: () => expect(stock.listStockedBatches).not.toHaveBeenCalled() });
authorizationCases({ name: "stockService.ledger", right: "INV.STOCK.VIEW", call: (a) => stockService.ledger(a, {}), untouched: () => expect(stock.listLedger).not.toHaveBeenCalled() });

describe("stockService.receiveBatch", () => {
  const line = { batchNo: "B1", expiryDate: future, quantity: 100, unitCost: "2.50", mrp: "4.00", gstRate: "0.00" };

  it("creates a new batch and puts the quantity into the given store, with a RECEIPT row for that store", async () => {
    stock.getStockForUpdate.mockResolvedValueOnce(0); // the store's row of the new batch is created at 0
    expect(await stockService.receiveBatch(TX, manager, { item, line, receiptId: 60, departmentId: MAIN.id })).toEqual({ batchId: 9, balance: 100 });
    expect(stock.insertBatch).toHaveBeenCalledWith({ campusId: 1, itemId: 1, batchNo: "B1", expiryDate: future, unitCost: "2.50", mrp: "4.00", gstRate: "0.00" }, TX);
    expect(stock.getStockForUpdate).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN.id, batchId: 9 }, TX);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN.id, batchId: 9, quantity: 100 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: MAIN.id, itemId: 1, batchId: 9, movementType: "RECEIPT", quantity: 100, balanceAfter: 100, sourceType: "PURCHASE_RECEIPT", sourceId: 60, reason: null, createdBy: manager.id },
      TX,
    );
  });

  it("adds to an existing batch in the store it is received into, not another", async () => {
    stock.getBatchByNoForUpdate.mockResolvedValue(batch());
    expect(await stockService.receiveBatch(TX, manager, { item, line: { ...line, quantity: 10 }, receiptId: 60, departmentId: WARD.id })).toEqual({ batchId: 9, balance: 15 });
    expect(stock.insertBatch).not.toHaveBeenCalled();
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: WARD.id, batchId: 9, quantity: 15 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ departmentId: WARD.id, quantity: 10, balanceAfter: 15 }), TX);
  });

  it("puts the quantity plus the free quantity into the store, in one RECEIPT row (free goods are stock, not billed)", async () => {
    stock.getStockForUpdate.mockResolvedValueOnce(0);
    expect(await stockService.receiveBatch(TX, manager, { item, line: { ...line, quantity: 10, freeQuantity: 2 }, receiptId: 60, departmentId: MAIN.id })).toEqual({ batchId: 9, balance: 12 });
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN.id, batchId: 9, quantity: 12 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledTimes(1);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ movementType: "RECEIPT", quantity: 12, balanceAfter: 12 }), TX);
  });

  it("refuses an existing batch number with a different expiry, cost, MRP or GST rate (the same-batch rule)", async () => {
    for (const patch of [{ expiryDate: addDays(future, 1) }, { unitCost: "2.60" }, { mrp: "5.00" }, { gstRate: "5.00" }]) {
      stock.getBatchByNoForUpdate.mockResolvedValue(batch(patch));
      await expect(stockService.receiveBatch(TX, manager, { item, line, receiptId: 60, departmentId: MAIN.id })).rejects.toThrow(/Use a new batch number/);
    }
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
  });

  it("refuses without a store and writes nothing", async () => {
    await expect(stockService.receiveBatch(TX, manager, { item, line, receiptId: 60 })).rejects.toThrow(/Choose the store/);
    await expect(stockService.receiveBatch(TX, manager, { item, line, receiptId: 60, departmentId: null })).rejects.toThrow(/Choose the store/);
    expect(stock.getBatchByNoForUpdate).not.toHaveBeenCalled();
    expect(stock.insertBatch).not.toHaveBeenCalled();
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });
});

describe("stockService.move to another store (a transfer)", () => {
  const issue = (extra = {}) => ({ batchId: 9, fromDepartmentId: MAIN.id, kind: "ISSUE", quantity: 30, reason: "For the ward", departmentId: WARD.id, ...extra });

  it("takes the quantity out of the source store (ISSUE) and puts it into the destination (TRANSFER_IN), same adjustment, one transaction", async () => {
    expect(await stockService.move(manager, issue())).toEqual({ adjustmentId: 70, balance: 70 });
    // Store rows locked in department id order.
    expect(stock.getStockForUpdate.mock.calls).toEqual([
      [{ campusId: 1, departmentId: MAIN.id, batchId: 9 }, TX],
      [{ campusId: 1, departmentId: WARD.id, batchId: 9 }, TX],
    ]);
    expect(stock.setStockQuantity.mock.calls).toEqual([
      [{ campusId: 1, departmentId: MAIN.id, batchId: 9, quantity: 70 }, TX],
      [{ campusId: 1, departmentId: WARD.id, batchId: 9, quantity: 35 }, TX],
    ]);
    expect(stock.insertLedger.mock.calls).toEqual([
      [{ campusId: 1, departmentId: MAIN.id, itemId: 1, batchId: 9, movementType: "ISSUE", quantity: -30, balanceAfter: 70, sourceType: "ADJUSTMENT", sourceId: 70, reason: "For the ward", createdBy: manager.id }, TX],
      [{ campusId: 1, departmentId: WARD.id, itemId: 1, batchId: 9, movementType: "TRANSFER_IN", quantity: 30, balanceAfter: 35, sourceType: "ADJUSTMENT", sourceId: 70, reason: "For the ward", createdBy: manager.id }, TX],
    ]);
    expect(stock.insertAdjustment).toHaveBeenCalledWith({ campusId: 1, itemId: 1, batchId: 9, kind: "ISSUE", quantity: 30, reason: "For the ward", createdBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "STOCK_ISSUE", entityId: 70, newValues: expect.objectContaining({ fromDepartmentId: MAIN.id, departmentId: WARD.id, balanceAfter: 70, departmentBalanceAfter: 35 }) }),
      TX,
    );
  });

  it("transfers back from the ward store, measured against the ward's own quantity", async () => {
    await expect(stockService.move(manager, issue({ fromDepartmentId: WARD.id, departmentId: MAIN.id, quantity: 6 }))).rejects.toThrow(/Only 5/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
    expect(stock.insertAdjustment).not.toHaveBeenCalled();
    expect(await stockService.move(manager, issue({ fromDepartmentId: WARD.id, departmentId: MAIN.id, quantity: 5 }))).toEqual({ adjustmentId: 70, balance: 0 });
    expect(stock.insertLedger.mock.calls.map(([r]) => [r.departmentId, r.movementType, r.quantity, r.balanceAfter, r.sourceId])).toEqual([
      [WARD.id, "ISSUE", -5, 0, 70],
      [MAIN.id, "TRANSFER_IN", 5, 105, 70],
    ]);
  });

  it("refuses a destination that is not a store of this campus, the source itself, and a destination on anything but an issue", async () => {
    await expect(stockService.move(manager, issue({ departmentId: 99 }))).rejects.toThrow(/Choose a store of this campus to issue to/);
    await expect(stockService.move(manager, issue({ departmentId: MAIN.id }))).rejects.toThrow(/different store/);
    await expect(stockService.move(manager, issue({ kind: "INCREASE" }))).rejects.toThrow(/Only an issue/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });

  it("refuses a source that is not a store of this campus", async () => {
    await expect(stockService.move(manager, issue({ fromDepartmentId: 99 }))).rejects.toThrow(/Choose a store of this campus/);
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
  });

  it("touches only the source store for an ordinary issue", async () => {
    await stockService.move(manager, { batchId: 9, fromDepartmentId: MAIN.id, kind: "ISSUE", quantity: 30, reason: "Used in dressing room" });
    expect(stock.getStockForUpdate.mock.calls).toEqual([[{ campusId: 1, departmentId: MAIN.id, batchId: 9 }, TX]]);
    expect(stock.insertLedger).toHaveBeenCalledTimes(1);
  });
});

describe("stockService.move", () => {
  const move = (extra = {}) => ({ batchId: 9, fromDepartmentId: MAIN.id, kind: "ISSUE", quantity: 30, reason: "Used in dressing room", ...extra });

  it("issues stock: store quantity down, adjustment and ledger row (signed, for the store), audited, in one transaction", async () => {
    expect(await stockService.move(manager, move())).toEqual({ adjustmentId: 70, balance: 70 });
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN.id, batchId: 9, quantity: 70 }, TX);
    expect(stock.insertAdjustment).toHaveBeenCalledWith(expect.objectContaining({ kind: "ISSUE", quantity: 30, reason: "Used in dressing room", createdBy: manager.id }), TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ departmentId: MAIN.id, movementType: "ISSUE", quantity: -30, balanceAfter: 70, sourceType: "ADJUSTMENT", sourceId: 70 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "STOCK_ISSUE" }), TX);
  });

  it("adjusts up and down with the right ledger movement", async () => {
    expect(await stockService.move(manager, move({ kind: "INCREASE", quantity: 5 }))).toMatchObject({ balance: 105 });
    expect(stock.insertLedger).toHaveBeenLastCalledWith(expect.objectContaining({ departmentId: MAIN.id, movementType: "ADJUST_IN", quantity: 5, balanceAfter: 105 }), TX);
    expect(await stockService.move(manager, move({ kind: "DECREASE", quantity: 100 }))).toMatchObject({ balance: 0 });
    expect(stock.insertLedger).toHaveBeenLastCalledWith(expect.objectContaining({ departmentId: MAIN.id, movementType: "ADJUST_OUT", quantity: -100, balanceAfter: 0 }), TX);
  });

  it("adjusts a store that has never held the batch up from 0", async () => {
    stock.getStockableDepartment.mockResolvedValue({ id: 6, code: "OT", name: "OT store" });
    expect(await stockService.move(manager, move({ fromDepartmentId: 6, kind: "INCREASE", quantity: 3 }))).toMatchObject({ balance: 3 });
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: 6, batchId: 9, quantity: 3 }, TX);
  });

  it("never takes out more than the source store holds", async () => {
    await expect(stockService.move(manager, move({ quantity: 101 }))).rejects.toThrow(/Only 100/);
    await expect(stockService.move(manager, move({ fromDepartmentId: WARD.id, kind: "DECREASE", quantity: 9 }))).rejects.toThrow(/Only 5/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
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

  it("needs a reason and a source store, and treats a batch of another campus as not found", async () => {
    await expect(stockService.move(manager, move({ reason: " " }))).rejects.toThrow();
    await expect(stockService.move(manager, move({ fromDepartmentId: undefined }))).rejects.toThrow();
    stock.getBatchForUpdate.mockResolvedValue(batch({ campusId: 2 }));
    await expect(stockService.move(manager, move())).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });
});

describe("stockService.returnToSupplier (purchase return)", () => {
  it("takes the quantity out of the store with a negative PURCHASE_RETURN row carrying the store's balance after", async () => {
    expect(await stockService.returnToSupplier(TX, manager, { batch: batch(), departmentId: MAIN.id, quantity: 30, returnId: 81, returnNo: "DN-0001" })).toBe(70);
    expect(stock.getStockForUpdate).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN.id, batchId: 9 }, TX);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN.id, batchId: 9, quantity: 70 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: MAIN.id, itemId: 1, batchId: 9, movementType: "PURCHASE_RETURN", quantity: -30, balanceAfter: 70, sourceType: "PURCHASE_RETURN", sourceId: 81, reason: "Return DN-0001", createdBy: manager.id },
      TX,
    );
  });

  it("refuses to take the store below zero and writes nothing", async () => {
    await expect(stockService.returnToSupplier(TX, manager, { batch: batch(), departmentId: WARD.id, quantity: 6, returnId: 81, returnNo: "DN-0001" })).rejects.toThrow(/only 5 TAB is available/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });

  it("returns an expired batch (that is the usual reason to send it back)", async () => {
    const expired = batch({ expiryDate: addDays(today, -1) });
    expect(await stockService.returnToSupplier(TX, manager, { batch: expired, departmentId: WARD.id, quantity: 5, returnId: 81, returnNo: "DN-0001" })).toBe(0);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ departmentId: WARD.id, movementType: "PURCHASE_RETURN", quantity: -5, balanceAfter: 0 }), TX);
  });
});

describe("stockService.transferOut / transferIn (stock transfer)", () => {
  const out = (extra = {}) => ({ batch: batch(), departmentId: MAIN.id, quantity: 30, transferId: 91, transferNo: "ST-0001", ...extra });

  it("writes OUT of the source then IN to the destination, each with its own store balance", async () => {
    expect(await stockService.transferOut(TX, manager, out())).toBe(70);
    expect(await stockService.transferIn(TX, manager, { batchId: 9, departmentId: WARD.id, quantity: 30, transferId: 91, transferNo: "ST-0001" })).toBe(35);
    expect(stock.getBatchForUpdate).toHaveBeenCalledWith(9, TX); // transferIn locks the batch by id
    expect(stock.setStockQuantity.mock.calls).toEqual([
      [{ campusId: 1, departmentId: MAIN.id, batchId: 9, quantity: 70 }, TX],
      [{ campusId: 1, departmentId: WARD.id, batchId: 9, quantity: 35 }, TX],
    ]);
    expect(stock.insertLedger.mock.calls).toEqual([
      [{ campusId: 1, departmentId: MAIN.id, itemId: 1, batchId: 9, movementType: "TRANSFER_OUT", quantity: -30, balanceAfter: 70, sourceType: "STOCK_TRANSFER", sourceId: 91, reason: "Transfer ST-0001", createdBy: manager.id }, TX],
      [{ campusId: 1, departmentId: WARD.id, itemId: 1, batchId: 9, movementType: "TRANSFER_IN", quantity: 30, balanceAfter: 35, sourceType: "STOCK_TRANSFER", sourceId: 91, reason: "Transfer ST-0001", createdBy: manager.id }, TX],
    ]);
  });

  it("refuses to move an expired batch and points to writing it off", async () => {
    await expect(stockService.transferOut(TX, manager, out({ batch: batch({ expiryDate: addDays(today, -1) }) }))).rejects.toThrow(/expired and cannot be transferred\. Write it off/);
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });

  it("refuses to move more than the source store holds", async () => {
    await expect(stockService.transferOut(TX, manager, out({ departmentId: WARD.id, quantity: 6 }))).rejects.toThrow(/only 5 TAB is available/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });

  it("treats a destination batch of another campus as not found", async () => {
    stock.getBatchForUpdate.mockResolvedValue(batch({ campusId: 2 }));
    await expect(stockService.transferIn(TX, manager, { batchId: 9, departmentId: WARD.id, quantity: 1, transferId: 91, transferNo: "ST-0001" })).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });
});

describe("stockService.lockStoreBatches", () => {
  beforeEach(() => {
    stock.getBatchForUpdate.mockImplementation(async (id) => batch({ id, batchNo: `B${id}` }));
    stock.getStockForUpdate.mockImplementation(async ({ departmentId, batchId }) => (batchId === 9 ? (held.get(`${departmentId}:9`) ?? 0) : 7));
  });

  it("locks batches ascending, each followed by its store rows in department order, once per pair, and returns them keyed batch:store", async () => {
    const found = await stockService.lockStoreBatches(TX, manager, [
      { batchId: 12, departmentId: WARD.id },
      { batchId: 9, departmentId: WARD.id },
      { batchId: 12, departmentId: MAIN.id },
      { batchId: 9, departmentId: MAIN.id },
      { batchId: 9, departmentId: WARD.id }, // a repeat is locked once
    ]);
    expect(stock.getBatchForUpdate.mock.calls).toEqual([
      [9, TX],
      [12, TX],
    ]);
    expect(stock.getStockForUpdate.mock.calls).toEqual([
      [{ campusId: 1, departmentId: MAIN.id, batchId: 9 }, TX],
      [{ campusId: 1, departmentId: WARD.id, batchId: 9 }, TX],
      [{ campusId: 1, departmentId: MAIN.id, batchId: 12 }, TX],
      [{ campusId: 1, departmentId: WARD.id, batchId: 12 }, TX],
    ]);
    // Batch 9 and its store rows are locked before batch 12 is (the order lockBatches uses for a sale).
    const order = (fn, i) => fn.mock.invocationCallOrder[i];
    expect(order(stock.getBatchForUpdate, 0)).toBeLessThan(order(stock.getStockForUpdate, 0));
    expect(order(stock.getStockForUpdate, 1)).toBeLessThan(order(stock.getBatchForUpdate, 1));
    expect(order(stock.getBatchForUpdate, 1)).toBeLessThan(order(stock.getStockForUpdate, 2));

    expect([...found.keys()]).toEqual([`9:${MAIN.id}`, `9:${WARD.id}`, `12:${MAIN.id}`, `12:${WARD.id}`]);
    expect(found.get(`9:${MAIN.id}`)).toMatchObject({ id: 9, batchNo: "B9", departmentId: MAIN.id, qtyOnHand: 100 });
    expect(found.get(`9:${WARD.id}`)).toMatchObject({ id: 9, departmentId: WARD.id, qtyOnHand: 5 });
    expect(found.get(`12:${WARD.id}`)).toMatchObject({ id: 12, departmentId: WARD.id, qtyOnHand: 7 });
  });

  it("treats a batch of another campus as not found and locks no store row of it", async () => {
    stock.getBatchForUpdate.mockResolvedValue(batch({ campusId: 2 }));
    await expect(stockService.lockStoreBatches(TX, manager, [{ batchId: 9, departmentId: MAIN.id }])).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
  });
});

describe("stockService.ledger", () => {
  it("defaults to the last 30 days and passes the item filter on", async () => {
    stock.listLedger.mockResolvedValue([]);
    const result = await stockService.ledger(manager, { itemId: "1" });
    expect(result.to).toBe(today);
    expect(result.from).toBe(addDays(today, -30));
    expect(stock.listLedger).toHaveBeenCalledWith(1, { itemId: 1, departmentId: null, from: result.from, to: today });
  });

  it("passes a store filter on", async () => {
    stock.listLedger.mockResolvedValue([]);
    const result = await stockService.ledger(manager, { departmentId: "4" });
    expect(result.departmentId).toBe(4);
    expect(stock.listLedger).toHaveBeenCalledWith(1, { itemId: null, departmentId: 4, from: result.from, to: today });
  });

  it("ignores a junk filter and refuses a range that ends before it starts", async () => {
    stock.listLedger.mockResolvedValue([]);
    await stockService.ledger(manager, { itemId: "abc", from: "nonsense" });
    expect(stock.listLedger).toHaveBeenCalledWith(1, expect.objectContaining({ itemId: null, departmentId: null }));
    await expect(stockService.ledger(manager, { from: "2026-12-02", to: "2026-12-01" })).rejects.toThrow(/after the end/);
  });
});

describe("stockService.overview", () => {
  const row = (extra = {}) => ({ ...batch(), batchId: 9, departmentId: MAIN.id, departmentName: MAIN.name, qtyOnHand: 100, ...extra });

  it("marks stock rows by expiry, values them, and keeps an out-of-stock active item in the list", async () => {
    masters.listItems.mockResolvedValue([
      { id: 1, code: "PARA500", name: "Paracetamol", categoryName: "Tablets", unit: "TAB", reorderLevel: 200, isActive: true },
      { id: 2, code: "OLD", name: "Old item", categoryName: "Tablets", unit: "TAB", reorderLevel: 0, isActive: false },
    ]);
    stock.listStockedBatches.mockResolvedValue([row({ expiryDate: addDays(today, 10) }), row({ id: 10, batchId: 10, batchNo: "B0", expiryDate: addDays(today, -5), qtyOnHand: 10 })]);
    const o = await stockService.overview(manager);
    expect(stock.listStockedBatches).toHaveBeenCalledWith(1, { departmentId: null });
    expect(o.batches.map((b) => [b.batchNo, b.expiryState, b.value])).toEqual([["B1", "NEAR", "250.00"], ["B0", "EXPIRED", "25.00"]]);
    expect(o.items).toHaveLength(1); // the inactive item with no stock is hidden
    expect(o.items[0]).toMatchObject({ totalQty: 110, isLow: true });
  });

  it("sums a batch held in two stores into the item total, one row per store", async () => {
    masters.listItems.mockResolvedValue([{ id: 1, code: "PARA500", name: "Paracetamol", categoryName: "Tablets", unit: "TAB", reorderLevel: 0, isActive: true }]);
    stock.listStockedBatches.mockResolvedValue([row(), row({ departmentId: WARD.id, departmentName: WARD.name, qtyOnHand: 5 })]);
    const o = await stockService.overview(manager);
    expect(o.batches.map((b) => [b.departmentId, b.qtyOnHand, b.value])).toEqual([[MAIN.id, 100, "250.00"], [WARD.id, 5, "12.50"]]);
    expect(o.items[0]).toMatchObject({ totalQty: 105, batchCount: 1, stockValue: "262.50" });
  });

  describe("filtered to one store", () => {
    // Item 1 (reorder level 50): 40 in MAIN + 5 in WARD = 45 across the campus. Item 2 (reorder level 10): 30 in MAIN only, none in WARD.
    beforeEach(() => {
      masters.listItems.mockResolvedValue([
        { id: 1, code: "PARA500", name: "Paracetamol", categoryName: "Tablets", unit: "TAB", reorderLevel: 50, isActive: true },
        { id: 2, code: "IBU400", name: "Ibuprofen", categoryName: "Tablets", unit: "TAB", reorderLevel: 10, isActive: true },
      ]);
      stock.listStockedBatches.mockResolvedValue([
        row({ qtyOnHand: 40 }),
        row({ departmentId: WARD.id, departmentName: WARD.name, qtyOnHand: 5 }),
        row({ id: 20, batchId: 20, itemId: 2, itemCode: "IBU400", itemName: "Ibuprofen", batchNo: "I1", qtyOnHand: 30 }),
      ]);
    });

    it("shows the ward's own totalQty 5 but the campus-wide isLow: 45 across the campus <= reorder level 50 is TRUE", async () => {
      const o = await stockService.overview(manager, { departmentId: "4" });
      // One query for every store; the store filter is applied to the rows afterwards.
      expect(stock.listStockedBatches).toHaveBeenCalledTimes(1);
      expect(stock.listStockedBatches).toHaveBeenCalledWith(1, { departmentId: null });
      expect(o.items.map((i) => [i.id, i.totalQty, i.stockValue, i.batchCount, i.isLow])).toEqual([[1, 5, "12.50", 1, true]]);
      expect(o.batches.map((b) => [b.itemId, b.departmentId, b.qtyOnHand, b.value])).toEqual([[1, WARD.id, 5, "12.50"]]);
    });

    it("does not list an item with no stock in the chosen store (Ibuprofen is only in MAIN)", async () => {
      const o = await stockService.overview(manager, { departmentId: WARD.id });
      expect(o.items.map((i) => i.id)).toEqual([1]);
    });

    it("leaves the all-stores view as it was: campus totals, every active item, isLow on the campus total", async () => {
      const o = await stockService.overview(manager);
      expect(o.items.map((i) => [i.id, i.totalQty, i.isLow])).toEqual([
        [1, 45, true],
        [2, 30, false],
      ]);
      expect(o.batches).toHaveLength(3);
    });
  });
});

describe("stockService.departmentStock", () => {
  it("reads the stores and the same stock rows, for one store when asked", async () => {
    const departmentStockReader = makeActor({ permissions: ["INV.DEPTSTOCK.VIEW"] });
    stock.listStockableDepartments.mockResolvedValue([{ id: WARD.id, code: WARD.code, name: WARD.name, organizationName: "Org" }]);
    stock.listStockedBatches.mockResolvedValue([{ ...batch(), batchId: 9, departmentId: WARD.id, departmentName: WARD.name, qtyOnHand: 5 }]);
    const result = await stockService.departmentStock(departmentStockReader, { departmentId: WARD.id });
    expect(stock.listStockedBatches).toHaveBeenCalledWith(1, { departmentId: WARD.id });
    expect(result.batches.map((b) => [b.departmentId, b.qtyOnHand, b.value])).toEqual([[WARD.id, 5, "12.50"]]);
    await expect(stockService.departmentStock(manager)).rejects.toMatchObject({ status: 403 });
  });
});

describe("stockService.storeOptions (the store filter of the Stock and Ledger pages)", () => {
  authorizationCases({ name: "stockService.storeOptions", right: "INV.STOCK.VIEW", call: (a) => { stock.listStockableDepartments.mockResolvedValue([]); return stockService.storeOptions(a); }, untouched: () => expect(stock.listStockableDepartments).not.toHaveBeenCalled() });

  it("lists the active stores of the campus", async () => {
    stock.listStockableDepartments.mockResolvedValue([{ id: MAIN.id, code: MAIN.code, name: MAIN.name, organizationName: "Org" }]);
    expect(await stockService.storeOptions(manager)).toEqual([{ id: MAIN.id, code: MAIN.code, name: MAIN.name }]);
    expect(stock.listStockableDepartments).toHaveBeenCalledWith(1);
  });
});
