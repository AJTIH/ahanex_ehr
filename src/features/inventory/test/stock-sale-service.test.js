import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/inventory/repositories/masterRepository", () => ({ listItems: vi.fn(), getItem: vi.fn() }));
vi.mock("@/features/inventory/repositories/stockRepository", () => ({
  getBatchForUpdate: vi.fn(),
  setBatchQuantity: vi.fn(),
  insertLedger: vi.fn(),
}));

const stock = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const actor = makeActor({ id: 12, permissions: [] });
const batch = (extra = {}) => ({ id: 9, campusId: 1, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol", unit: "TAB", batchNo: "B1", expiryDate: addDays(today, 100), unitCost: "2.50", mrp: "4.00", qtyOnHand: 100, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  stock.getBatchForUpdate.mockImplementation(async (id) => (id === 9 ? batch() : id === 8 ? batch({ id: 8, batchNo: "B0" }) : null));
});

describe("stockService.lockBatches", () => {
  it("locks the batches in id order whatever the order asked for, once each, and returns them by id", async () => {
    const found = await stockService.lockBatches(TX, actor, [9, 8, 9]);
    expect(stock.getBatchForUpdate.mock.calls.map((c) => c[0])).toEqual([8, 9]);
    expect([...found.keys()]).toEqual([8, 9]);
  });

  it("treats a missing batch, or one of another campus, as not found", async () => {
    await expect(stockService.lockBatches(TX, actor, [77])).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    stock.getBatchForUpdate.mockResolvedValue(batch({ campusId: 2 }));
    await expect(stockService.lockBatches(TX, actor, [9])).rejects.toMatchObject({ code: "BATCH_NOT_FOUND" });
  });
});

describe("stockService.sell", () => {
  it("takes the quantity out of the batch and writes a negative SALE ledger row", async () => {
    expect(await stockService.sell(TX, actor, { batch: batch(), quantity: 30, saleId: 70, saleNo: "PS0000007" })).toBe(70);
    expect(stock.setBatchQuantity).toHaveBeenCalledWith(9, 70, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(
      expect.objectContaining({ batchId: 9, movementType: "SALE", quantity: -30, balanceAfter: 70, sourceType: "PHARMACY_SALE", sourceId: 70, createdBy: 12 }),
      TX,
    );
  });

  it("sells the last unit but never goes below zero", async () => {
    await expect(stockService.sell(TX, actor, { batch: batch({ qtyOnHand: 5 }), quantity: 5, saleId: 1, saleNo: "S" })).resolves.toBe(0);
    await expect(stockService.sell(TX, actor, { batch: batch({ qtyOnHand: 5 }), quantity: 6, saleId: 1, saleNo: "S" })).rejects.toThrow(/only 5/);
  });

  it("will not sell an expired batch, but a batch that expires today can still be sold", async () => {
    await expect(stockService.sell(TX, actor, { batch: batch({ expiryDate: addDays(today, -1) }), quantity: 1, saleId: 1, saleNo: "S" })).rejects.toThrow(/expired/);
    await expect(stockService.sell(TX, actor, { batch: batch({ expiryDate: today }), quantity: 1, saleId: 1, saleNo: "S" })).resolves.toBe(99);
    expect(stock.setBatchQuantity).toHaveBeenCalledTimes(1);
  });
});

describe("stockService.restore", () => {
  it("puts the quantity back and writes a positive SALE_RETURN ledger row", async () => {
    expect(await stockService.restore(TX, actor, { batchId: 9, quantity: 10, saleId: 70, saleNo: "PS0000007" })).toBe(110);
    expect(stock.setBatchQuantity).toHaveBeenCalledWith(9, 110, TX);
    expect(stock.insertLedger).toHaveBeenCalledWith(expect.objectContaining({ movementType: "SALE_RETURN", quantity: 10, balanceAfter: 110, sourceType: "PHARMACY_SALE", sourceId: 70 }), TX);
  });

  it("restores even a batch that has expired since (the stock is real and must be accounted for)", async () => {
    stock.getBatchForUpdate.mockResolvedValue(batch({ expiryDate: addDays(today, -5), qtyOnHand: 0 }));
    await expect(stockService.restore(TX, actor, { batchId: 9, quantity: 4, saleId: 1, saleNo: "S" })).resolves.toBe(4);
  });
});
