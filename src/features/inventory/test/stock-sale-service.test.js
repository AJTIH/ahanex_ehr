import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({
  getBatchForUpdate: vi.fn(),
  getStockForUpdate: vi.fn(),
  setStockQuantity: vi.fn(),
  insertLedger: vi.fn(),
}));

const stock = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const actor = makeActor({ id: 12, permissions: [] });
const MAIN = 1;
const PHARM = 3;
// A batch's identity, as getBatchForUpdate returns it (no quantity: that is per store).
const identity = (extra = {}) => ({ id: 9, campusId: 1, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol", unit: "TAB", batchNo: "B1", expiryDate: addDays(today, 100), unitCost: "2.50", mrp: "4.00", gstRate: "0.00", ...extra });
// A batch as lockBatches returns it: the store and that store's quantity.
const locked = (extra = {}) => ({ ...identity(), departmentId: PHARM, qtyOnHand: 100, ...extra });

// Batch 9 is held 100 in MAIN and 5 in the pharmacy; batch 8 is held 20 in the pharmacy only.
const held = new Map([
  [`${MAIN}:9`, 100],
  [`${PHARM}:9`, 5],
  [`${PHARM}:8`, 20],
]);

beforeEach(() => {
  vi.clearAllMocks();
  stock.getBatchForUpdate.mockImplementation(async (id) => (id === 9 ? identity() : id === 8 ? identity({ id: 8, batchNo: "B0" }) : null));
  stock.getStockForUpdate.mockImplementation(async ({ departmentId, batchId }) => held.get(`${departmentId}:${batchId}`) ?? 0);
});

describe("a batch whose GST rate was retired later (Review Focus 6)", () => {
  it("is still locked and returned with its own rate: a sale is never checked against the GST rates master", async () => {
    stock.getBatchForUpdate.mockImplementation(async (id) => (id === 9 ? identity({ gstRate: "12.00" }) : null));
    const found = await stockService.lockBatches(TX, actor, [9], PHARM);
    expect(found.get(9)).toMatchObject({ gstRate: "12.00", qtyOnHand: 5 });
  });
});

describe("stockService.lockBatches", () => {
  it("locks the batches in id order whatever the order asked for, once each, and returns them by id", async () => {
    const found = await stockService.lockBatches(TX, actor, [9, 8, 9], PHARM);
    expect(stock.getBatchForUpdate.mock.calls.map((c) => c[0])).toEqual([8, 9]);
    expect(stock.getStockForUpdate.mock.calls).toEqual([
      [{ campusId: 1, departmentId: PHARM, batchId: 8 }, TX],
      [{ campusId: 1, departmentId: PHARM, batchId: 9 }, TX],
    ]);
    expect([...found.keys()]).toEqual([8, 9]);
  });

  it("returns the quantity of the requested store only (100 in MAIN and 5 in the pharmacy gives 5 for the pharmacy)", async () => {
    const found = await stockService.lockBatches(TX, actor, [9], PHARM);
    expect(found.get(9)).toEqual({ ...identity(), departmentId: PHARM, qtyOnHand: 5 });
    expect((await stockService.lockBatches(TX, actor, [9], MAIN)).get(9)).toMatchObject({ departmentId: MAIN, qtyOnHand: 100 });
  });

  it("gives 0 for a store that holds none of the batch", async () => {
    expect((await stockService.lockBatches(TX, actor, [8], MAIN)).get(8)).toMatchObject({ departmentId: MAIN, qtyOnHand: 0 });
  });

  it("treats a missing batch, or one of another campus, as not found", async () => {
    await expect(stockService.lockBatches(TX, actor, [77], PHARM)).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    stock.getBatchForUpdate.mockResolvedValue(identity({ campusId: 2 }));
    await expect(stockService.lockBatches(TX, actor, [9], PHARM)).rejects.toMatchObject({ code: "BATCH_NOT_FOUND" });
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
  });
});

describe("stockService.sell", () => {
  it("takes the quantity out of the store's stock and writes a negative SALE ledger row for that store", async () => {
    expect(await stockService.sell(TX, actor, { batch: locked({ departmentId: MAIN }), quantity: 30, saleId: 70, saleNo: "PS0000007" })).toBe(70);
    expect(stock.getStockForUpdate).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN, batchId: 9 }, TX);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN, batchId: 9, quantity: 70 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: MAIN, itemId: 4, batchId: 9, movementType: "SALE", quantity: -30, balanceAfter: 70, sourceType: "PHARMACY_SALE", sourceId: 70, reason: "Sale PS0000007", createdBy: 12 },
      TX,
    );
  });

  it("sells the last unit of the store but never takes it below zero, whatever another store holds", async () => {
    await expect(stockService.sell(TX, actor, { batch: locked({ qtyOnHand: 5 }), quantity: 5, saleId: 1, saleNo: "S" })).resolves.toBe(0);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: PHARM, batchId: 9, quantity: 0 }, TX);
    vi.clearAllMocks();
    await expect(stockService.sell(TX, actor, { batch: locked({ qtyOnHand: 5 }), quantity: 6, saleId: 1, saleNo: "S" })).rejects.toThrow(/only 5/);
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
  });

  it("will not sell an expired batch, but a batch that expires today can still be sold", async () => {
    await expect(stockService.sell(TX, actor, { batch: locked({ departmentId: MAIN, expiryDate: addDays(today, -1) }), quantity: 1, saleId: 1, saleNo: "S" })).rejects.toThrow(/expired/);
    await expect(stockService.sell(TX, actor, { batch: locked({ departmentId: MAIN, expiryDate: today }), quantity: 1, saleId: 1, saleNo: "S" })).resolves.toBe(99);
    expect(stock.setStockQuantity).toHaveBeenCalledTimes(1);
  });
});

describe("stockService.restore", () => {
  it("puts the quantity back into the given store and writes a positive SALE_RETURN ledger row for it", async () => {
    expect(await stockService.restore(TX, actor, { batchId: 9, departmentId: PHARM, quantity: 10, saleId: 70, saleNo: "PS0000007" })).toBe(15);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: PHARM, batchId: 9, quantity: 15 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: PHARM, itemId: 4, batchId: 9, movementType: "SALE_RETURN", quantity: 10, balanceAfter: 15, sourceType: "PHARMACY_SALE", sourceId: 70, reason: "Sale PS0000007 cancelled", createdBy: 12 },
      TX,
    );
  });

  it("a sale return passes its own source, reference and reason: the ledger row carries them, into the sale's store", async () => {
    expect(await stockService.restore(TX, actor, { batchId: 9, departmentId: PHARM, quantity: 3, reason: "Sale return CN0000001", sourceType: "PHARMACY_SALE_RETURN", sourceId: 55 })).toBe(8);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: PHARM, batchId: 9, quantity: 8 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: PHARM, itemId: 4, batchId: 9, movementType: "SALE_RETURN", quantity: 3, balanceAfter: 8, sourceType: "PHARMACY_SALE_RETURN", sourceId: 55, reason: "Sale return CN0000001", createdBy: 12 },
      TX,
    );
  });

  it("each of reason, sourceType and sourceId falls back on its own to the cancel values", async () => {
    await stockService.restore(TX, actor, { batchId: 9, departmentId: PHARM, quantity: 1, saleId: 70, saleNo: "PS7", sourceId: 99 });
    expect(stock.insertLedger).toHaveBeenLastCalledWith(expect.objectContaining({ sourceType: "PHARMACY_SALE", sourceId: 99, reason: "Sale PS7 cancelled" }), TX);
  });

  it("restores even a batch that has expired since (the stock is real and must be accounted for)", async () => {
    stock.getBatchForUpdate.mockResolvedValue(identity({ expiryDate: addDays(today, -5) }));
    stock.getStockForUpdate.mockResolvedValue(0);
    await expect(stockService.restore(TX, actor, { batchId: 9, departmentId: PHARM, quantity: 4, saleId: 1, saleNo: "S" })).resolves.toBe(4);
  });

  it("treats a batch of another campus as not found and changes nothing", async () => {
    stock.getBatchForUpdate.mockResolvedValue(identity({ campusId: 2 }));
    await expect(stockService.restore(TX, actor, { batchId: 9, departmentId: PHARM, quantity: 4, saleId: 1, saleNo: "S" })).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
  });
});

describe("stockService.issueToAdmission", () => {
  it("takes the quantity out of the store's stock with a negative IP_ISSUE row, and never below zero", async () => {
    expect(await stockService.issueToAdmission(TX, actor, { batch: locked({ departmentId: MAIN }), quantity: 6, issueId: 50, ipNo: "IP000001" })).toBe(94);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: MAIN, itemId: 4, batchId: 9, movementType: "IP_ISSUE", quantity: -6, balanceAfter: 94, sourceType: "IP_MEDICINE", sourceId: 50, reason: "Issued to IP000001", createdBy: 12 },
      TX,
    );
    await expect(stockService.issueToAdmission(TX, actor, { batch: locked(), quantity: 6, issueId: 50, ipNo: "IP000001" })).rejects.toThrow(/only 5/);
  });
});

describe("stockService.returnFromAdmission", () => {
  it("puts the quantity back into the given store with a positive IP_RETURN row for it", async () => {
    expect(await stockService.returnFromAdmission(TX, actor, { batchId: 9, departmentId: PHARM, quantity: 3, issueId: 50, ipNo: "IP000001" })).toBe(8);
    expect(stock.getStockForUpdate).toHaveBeenCalledWith({ campusId: 1, departmentId: PHARM, batchId: 9 }, TX);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: PHARM, batchId: 9, quantity: 8 }, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      { campusId: 1, departmentId: PHARM, itemId: 4, batchId: 9, movementType: "IP_RETURN", quantity: 3, balanceAfter: 8, sourceType: "IP_MEDICINE", sourceId: 50, reason: "Returned from IP000001", createdBy: 12 },
      TX,
    );
  });
});
