import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The stock transfer service with its repositories mocked. stockService is the real one (over a mocked stock repository), so the stock side of a
// transfer (lock order, both stores' balances, the ledger rows) is exercised as it runs; its methods used here are spied on, not replaced.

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
  getStockableDepartment: vi.fn(),
  listStockableDepartments: vi.fn(),
}));
vi.mock("@/features/purchase/repositories/purchaseOrderRepository", () => ({ getCampusTax: vi.fn() }));
vi.mock("@/features/purchase/repositories/stockTransferRepository", () => ({
  insertTransfer: vi.fn(),
  insertTransferLine: vi.fn(),
  getTransfer: vi.fn(),
  findTransferByRequestId: vi.fn(),
  listTransferLines: vi.fn(),
  listTransfers: vi.fn(),
  listStoreBatches: vi.fn(),
}));

const repo = await import("@/features/purchase/repositories/stockTransferRepository");
const poRepo = await import("@/features/purchase/repositories/purchaseOrderRepository");
const stock = await import("@/features/inventory/repositories/stockRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { errors } = await import("@/lib/errors");
const { stockTransferService } = await import("@/features/purchase/services/stockTransferService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const lockSpy = vi.spyOn(stockService, "lockStoreBatches");
const outSpy = vi.spyOn(stockService, "transferOut");
const inSpy = vi.spyOn(stockService, "transferIn");

const today = todayInClinic();
const admin = makeActor({ permissions: ["PUR.TRANSFER.VIEW", "PUR.TRANSFER.ADD", "PUR.TRANSFER.PRINT"] });
const REQUEST = "44444444-4444-4444-8444-444444444444";
const MAIN = 7;
const WARD = 8;
const TRANSFER_ID = 80;

const stores = new Map([
  [MAIN, { id: MAIN, code: "MAIN", name: "Main store" }],
  [WARD, { id: WARD, code: "WARD", name: "Ward store" }],
]);
// Batch 9 (Paracetamol) and batch 5 (a LOWER id, so stock order differs from the form's order); batch 6 is expired.
const batches = {
  9: { id: 9, campusId: 1, itemId: 4, itemCode: "PARA", itemName: "Paracetamol", unit: "TAB", batchNo: "B1", expiryDate: addDays(today, 200), unitCost: "10.00", mrp: "15.00", gstRate: "12.00" },
  5: { id: 5, campusId: 1, itemId: 6, itemCode: "AMOX", itemName: "Amoxicillin", unit: "CAP", batchNo: "B3", expiryDate: addDays(today, 90), unitCost: "8.00", mrp: "12.00", gstRate: "12.00" },
  6: { id: 6, campusId: 1, itemId: 5, itemCode: "IBU", itemName: "Ibuprofen", unit: "TAB", batchNo: "B2", expiryDate: addDays(today, -5), unitCost: "20.00", mrp: "30.00", gstRate: "5.00" },
};
const transferRow = (extra = {}) => ({
  id: TRANSFER_ID,
  campusId: 1,
  transferNo: "ST0000080",
  fromDepartmentId: MAIN,
  fromDepartmentName: "Main store",
  toDepartmentId: WARD,
  toDepartmentName: "Ward store",
  transferDate: today,
  reason: null,
  requestId: REQUEST,
  lineCount: 1,
  ...extra,
});
const input = (extra = {}) => ({ fromDepartmentId: MAIN, toDepartmentId: WARD, transferDate: today, reason: "Ward restock", lines: [{ batchId: 9, quantity: 5 }], requestId: REQUEST, ...extra });

let onHand; // `${batchId}:${departmentId}` -> quantity
const key = (batchId, departmentId) => `${batchId}:${departmentId}`;

beforeEach(() => {
  vi.clearAllMocks();
  onHand = { [key(9, MAIN)]: 50, [key(5, MAIN)]: 30, [key(6, MAIN)]: 20, [key(9, WARD)]: 2 };
  repo.findTransferByRequestId.mockResolvedValue(null);
  repo.insertTransfer.mockResolvedValue(TRANSFER_ID);
  repo.insertTransferLine.mockResolvedValue(1);
  // The repository is campus-scoped: another campus's transfer reads as missing.
  repo.getTransfer.mockImplementation(async (id, campusId) => (id === TRANSFER_ID && campusId === 1 ? transferRow() : null));
  repo.listTransferLines.mockResolvedValue([]);
  repo.listTransfers.mockResolvedValue({ rows: [], total: 0 });
  repo.listStoreBatches.mockResolvedValue([]);
  poRepo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: "32", gstin: "32BBBBB0000B1Z5" });
  // Only an active store of the campus (campus 1 here) is found.
  stock.getStockableDepartment.mockImplementation(async (campusId, id) => (campusId === 1 ? (stores.get(id) ?? null) : null));
  stock.listStockableDepartments.mockResolvedValue([...stores.values()].map((s) => ({ ...s, organizationName: "Org" })));
  stock.getBatchForUpdate.mockImplementation(async (id) => batches[id] ?? null);
  stock.getStockForUpdate.mockImplementation(async ({ batchId, departmentId }) => onHand[key(batchId, departmentId)] ?? 0);
  stock.setStockQuantity.mockImplementation(async ({ batchId, departmentId, quantity }) => {
    onHand[key(batchId, departmentId)] = quantity;
  });
  numberingService.issue.mockResolvedValue({ number: 80, formatted: "ST0000080" });
});

const nothingWritten = () => {
  expect(numberingService.issue).not.toHaveBeenCalled();
  expect(repo.insertTransfer).not.toHaveBeenCalled();
  expect(repo.insertTransferLine).not.toHaveBeenCalled();
  expect(stock.setStockQuantity).not.toHaveBeenCalled();
  expect(stock.insertLedger).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
// After a refusal inside the transaction (the number may have been issued and rolled back): no document, stock or audit row.
const noDocumentWritten = () => {
  expect(repo.insertTransfer).not.toHaveBeenCalled();
  expect(repo.insertTransferLine).not.toHaveBeenCalled();
  expect(stock.setStockQuantity).not.toHaveBeenCalled();
  expect(stock.insertLedger).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

authorizationCases({ name: "stockTransferService.formOptions", right: "PUR.TRANSFER.ADD", call: (a) => stockTransferService.formOptions(a), untouched: () => expect(stock.listStockableDepartments).not.toHaveBeenCalled() });
authorizationCases({ name: "stockTransferService.save", right: "PUR.TRANSFER.ADD", call: (a) => stockTransferService.save(a, input()), untouched: nothingWritten });
authorizationCases({ name: "stockTransferService.listRecent", right: "PUR.TRANSFER.VIEW", call: (a) => stockTransferService.listRecent(a, {}), untouched: () => expect(repo.listTransfers).not.toHaveBeenCalled() });
authorizationCases({ name: "stockTransferService.get", right: "PUR.TRANSFER.VIEW", call: (a) => stockTransferService.get(a, TRANSFER_ID), untouched: () => expect(repo.getTransfer).not.toHaveBeenCalled() });
authorizationCases({ name: "stockTransferService.document", right: "PUR.TRANSFER.PRINT", call: (a) => stockTransferService.document(a, TRANSFER_ID), untouched: () => expect(repo.getTransfer).not.toHaveBeenCalled() });

describe("stockTransferService: the return and goods receipt rights do not open it", () => {
  it("refuses a user who holds only PUR.RETURN.* and PUR.GRN.*", async () => {
    const other = makeActor({ permissions: ["PUR.RETURN.VIEW", "PUR.RETURN.ADD", "PUR.RETURN.PRINT", "PUR.GRN.VIEW", "PUR.GRN.ADD"] });
    await expect(stockTransferService.save(other, input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(stockTransferService.formOptions(other)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(stockTransferService.listRecent(other, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    nothingWritten();
  });
});

describe("stockTransferService: records of another campus are not found", () => {
  const elsewhere = makeActor({ campusId: 2, permissions: ["PUR.TRANSFER.VIEW", "PUR.TRANSFER.ADD", "PUR.TRANSFER.PRINT"] });

  it("a transfer of another campus is a 404 for get and document (and the print is not audited)", async () => {
    await expect(stockTransferService.get(elsewhere, TRANSFER_ID)).rejects.toMatchObject({ code: "STOCK_TRANSFER_NOT_FOUND", status: 404 });
    await expect(stockTransferService.document(elsewhere, TRANSFER_ID)).rejects.toMatchObject({ code: "STOCK_TRANSFER_NOT_FOUND", status: 404 });
    expect(repo.getTransfer).toHaveBeenCalledWith(TRANSFER_ID, 2);
    // Even if a row of another campus came back, it is refused.
    repo.getTransfer.mockResolvedValue(transferRow({ campusId: 2 }));
    await expect(stockTransferService.get(admin, TRANSFER_ID)).rejects.toMatchObject({ code: "STOCK_TRANSFER_NOT_FOUND" });
    await expect(stockTransferService.document(admin, TRANSFER_ID)).rejects.toMatchObject({ code: "STOCK_TRANSFER_NOT_FOUND" });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("an id that is not a number is a 404 without a read", async () => {
    await expect(stockTransferService.get(admin, "abc")).rejects.toMatchObject({ status: 404 });
    await expect(stockTransferService.document(admin, "abc")).rejects.toMatchObject({ status: 404 });
    expect(repo.getTransfer).not.toHaveBeenCalled();
  });

  it("stores of this campus are not stores of another: the save is refused before any lock", async () => {
    await expect(stockTransferService.save(elsewhere, input())).rejects.toMatchObject({ status: 400 });
    expect(stock.getStockableDepartment).toHaveBeenCalledWith(2, MAIN, TX);
    expect(lockSpy).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("a batch of another campus (stores found, batch is not of the acting campus) is Batch not found, and nothing is written", async () => {
    stock.getStockableDepartment.mockImplementation(async (_campus, id) => stores.get(id) ?? null);
    await expect(stockTransferService.save(elsewhere, input())).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404 });
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
    nothingWritten();
  });
});

describe("stockTransferService.formOptions", () => {
  it("lists the campus's active stores and, without a source, no batches", async () => {
    const options = await stockTransferService.formOptions(admin);
    expect(options.today).toBe(today);
    expect(options.stores.map((s) => s.id)).toEqual([MAIN, WARD]);
    expect(options.batches).toEqual([]);
    expect(stock.listStockableDepartments).toHaveBeenCalledWith(1);
    expect(repo.listStoreBatches).not.toHaveBeenCalled();
  });

  it("with a source store, offers its batches that are held and not expired (an expired one is filtered out)", async () => {
    repo.listStoreBatches.mockResolvedValue([
      { batchId: 9, itemName: "Paracetamol", expiryDate: addDays(today, 200), qtyOnHand: 50 },
      { batchId: 6, itemName: "Ibuprofen", expiryDate: addDays(today, -1), qtyOnHand: 20 },
      { batchId: 5, itemName: "Amoxicillin", expiryDate: addDays(today, 3), qtyOnHand: 30 },
      { batchId: 4, itemName: "Gloves", expiryDate: null, qtyOnHand: 10 },
      { batchId: 3, itemName: "Empty", expiryDate: addDays(today, 200), qtyOnHand: 0 },
    ]);
    const options = await stockTransferService.formOptions(admin, { fromDepartmentId: String(MAIN) });
    expect(repo.listStoreBatches).toHaveBeenCalledWith(1, MAIN);
    expect(options.batches.map((b) => b.batchId)).toEqual([9, 5, 4]);
    expect(options.truncated).toBe(false);
  });

  it("says the list was cut when the repository returned its full cap, even if expired ones are filtered out of it", async () => {
    repo.listStoreBatches.mockResolvedValue(Array.from({ length: 1000 }, (_, i) => ({ batchId: i + 1, itemName: "X", expiryDate: addDays(today, i % 2 ? -1 : 200), qtyOnHand: 5 })));
    const options = await stockTransferService.formOptions(admin, { fromDepartmentId: String(MAIN) });
    expect(options.batches).toHaveLength(500);
    expect(options.truncated).toBe(true);
  });

  it("refuses a source that is not an active store of this campus, before reading its batches", async () => {
    await expect(stockTransferService.formOptions(admin, { fromDepartmentId: 99 })).rejects.toMatchObject({ status: 400 });
    await expect(stockTransferService.formOptions(admin, { fromDepartmentId: "abc" })).rejects.toMatchObject({ status: 400 });
    expect(repo.listStoreBatches).not.toHaveBeenCalled();
  });
});

describe("stockTransferService.listRecent / get / document", () => {
  it("is bounded to the last 30 days by default, a page at a time, with the filters passed on", async () => {
    const result = await stockTransferService.listRecent(admin, { departmentId: "7", q: "ST00" });
    expect(repo.listTransfers.mock.calls[0][0]).toBe(1);
    const args = repo.listTransfers.mock.calls[0][1];
    expect(args).toMatchObject({ from: addDays(today, -30), to: today, departmentId: 7, q: "ST00", offset: 0 });
    expect(args.limit).toBeGreaterThan(0);
    expect(result).toMatchObject({ page: 1, total: 0 });
  });

  it("refuses a range that ends before it starts", async () => {
    await expect(stockTransferService.listRecent(admin, { from: "2026-12-02", to: "2026-12-01" })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/after the end/) });
    expect(repo.listTransfers).not.toHaveBeenCalled();
  });

  it("gets the transfer of this campus with its lines", async () => {
    repo.listTransferLines.mockResolvedValue([{ id: 1, lineNo: 1 }]);
    const view = await stockTransferService.get(admin, TRANSFER_ID);
    expect(repo.getTransfer).toHaveBeenCalledWith(TRANSFER_ID, 1);
    expect(view).toMatchObject({ transfer: { id: TRANSFER_ID, transferNo: "ST0000080" }, lines: [{ id: 1 }] });
  });

  it("prints the transfer and audits the print in a transaction", async () => {
    repo.listTransferLines.mockResolvedValue([{ id: 1, lineNo: 1, quantity: 5 }, { id: 2, lineNo: 2, quantity: 3 }]);
    const doc = await stockTransferService.document(admin, TRANSFER_ID);
    expect(doc.transfer.transferNo).toBe("ST0000080");
    expect(doc.totals).toEqual({ lineCount: 2, quantity: 8 });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "STOCK_TRANSFER_PRINTED", entityType: "stock_transfers", entityId: TRANSFER_ID }), TX);
  });
});

describe("stockTransferService.save: the posting", () => {
  it("validates before it locks, writes header, line, both stores' stock and ledger in one transaction and audits there", async () => {
    const result = await stockTransferService.save(admin, input());
    expect(result).toEqual({ id: TRANSFER_ID, transferNo: "ST0000080", lineCount: 1 });

    expect(repo.findTransferByRequestId).toHaveBeenCalledWith(1, REQUEST, TX);
    expect(stock.getStockableDepartment).toHaveBeenCalledWith(1, MAIN, TX);
    expect(stock.getStockableDepartment).toHaveBeenCalledWith(1, WARD, TX);
    expect(lockSpy).toHaveBeenCalledWith(TX, admin, [
      { batchId: 9, departmentId: MAIN },
      { batchId: 9, departmentId: WARD },
    ]);
    expect(numberingService.issue).toHaveBeenCalledTimes(1);
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "STOCK_TRANSFER" });

    const order = (fn) => fn.mock.invocationCallOrder[0];
    expect(order(repo.findTransferByRequestId)).toBeLessThan(order(stock.getStockableDepartment));
    expect(order(stock.getStockableDepartment)).toBeLessThan(order(lockSpy));
    expect(stock.getStockableDepartment.mock.invocationCallOrder[1]).toBeLessThan(order(lockSpy));
    expect(order(stock.getBatchForUpdate)).toBeLessThan(order(numberingService.issue));
    expect(order(numberingService.issue)).toBeLessThan(order(repo.insertTransfer));
    expect(order(repo.insertTransferLine)).toBeLessThan(order(outSpy));
    expect(order(stock.insertLedger)).toBeLessThan(order(auditService.record));

    expect(repo.insertTransfer).toHaveBeenCalledWith(
      { campusId: 1, transferNo: "ST0000080", fromDepartmentId: MAIN, toDepartmentId: WARD, transferDate: today, reason: "Ward restock", requestId: REQUEST, createdBy: admin.id },
      TX,
    );
    expect(repo.insertTransferLine).toHaveBeenCalledWith({ transferId: TRANSFER_ID, lineNo: 1, itemId: 4, batchId: 9, quantity: 5 }, TX);

    // The two ledger rows: OUT of the source (negative, with its balance), IN to the destination (positive, with its balance).
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN, batchId: 9, quantity: 45 }, TX);
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: WARD, batchId: 9, quantity: 7 }, TX);
    const ledger = stock.insertLedger.mock.calls.map((c) => c[0]);
    expect(ledger).toHaveLength(2);
    expect(ledger[0]).toMatchObject({ departmentId: MAIN, batchId: 9, itemId: 4, movementType: "TRANSFER_OUT", sourceType: "STOCK_TRANSFER", sourceId: TRANSFER_ID, quantity: -5, balanceAfter: 45 });
    expect(ledger[1]).toMatchObject({ departmentId: WARD, batchId: 9, itemId: 4, movementType: "TRANSFER_IN", sourceType: "STOCK_TRANSFER", sourceId: TRANSFER_ID, quantity: 5, balanceAfter: 7 });
    // The batch's total across stores is unchanged.
    expect(ledger[0].quantity + ledger[1].quantity).toBe(0);

    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "STOCK_TRANSFERRED",
        entityType: "stock_transfers",
        entityId: TRANSFER_ID,
        newValues: { transferNo: "ST0000080", fromDepartmentId: MAIN, toDepartmentId: WARD, transferDate: today, lineCount: 1 },
      }),
      TX,
    );
  });

  it("posts transferOut before transferIn for every line, lines in ascending batch id, while the lines keep the form's order", async () => {
    await stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 2 }, { batchId: 5, quantity: 1 }] }));
    expect(outSpy.mock.calls.map((c) => c[2].batch.id)).toEqual([5, 9]);
    expect(inSpy.mock.calls.map((c) => c[2].batchId)).toEqual([5, 9]);
    // OUT then IN per line: out(5) < in(5) < out(9) < in(9).
    const seq = [outSpy.mock.invocationCallOrder[0], inSpy.mock.invocationCallOrder[0], outSpy.mock.invocationCallOrder[1], inSpy.mock.invocationCallOrder[1]];
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
    expect(outSpy.mock.calls.every((c) => c[0] === TX && c[2].departmentId === MAIN && c[2].transferId === TRANSFER_ID && c[2].transferNo === "ST0000080")).toBe(true);
    expect(inSpy.mock.calls.every((c) => c[0] === TX && c[2].departmentId === WARD && c[2].transferId === TRANSFER_ID)).toBe(true);
    expect(stock.insertLedger.mock.calls.map((c) => [c[0].batchId, c[0].movementType])).toEqual([
      [5, "TRANSFER_OUT"],
      [5, "TRANSFER_IN"],
      [9, "TRANSFER_OUT"],
      [9, "TRANSFER_IN"],
    ]);
    expect(repo.insertTransferLine.mock.calls.map((c) => [c[0].lineNo, c[0].batchId])).toEqual([
      [1, 9],
      [2, 5],
    ]);
    // Both stores of every batch are locked, for the global order.
    expect(lockSpy).toHaveBeenCalledWith(TX, admin, [
      { batchId: 9, departmentId: MAIN },
      { batchId: 9, departmentId: WARD },
      { batchId: 5, departmentId: MAIN },
      { batchId: 5, departmentId: WARD },
    ]);
    expect(stock.getBatchForUpdate.mock.calls.map((c) => c[0]).slice(0, 2)).toEqual([5, 9]);
    expect(numberingService.issue).toHaveBeenCalledTimes(1);
  });

  it("moves the whole quantity a store holds (down to zero)", async () => {
    await stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 50 }] }));
    expect(stock.setStockQuantity).toHaveBeenCalledWith({ campusId: 1, departmentId: MAIN, batchId: 9, quantity: 0 }, TX);
  });

  it("the optional reason may be blank (stored as null)", async () => {
    await stockTransferService.save(admin, input({ reason: "" }));
    expect(repo.insertTransfer.mock.calls[0][0].reason).toBeNull();
  });
});

describe("stockTransferService.save: refusals", () => {
  it("refuses source = destination before any store read or lock", async () => {
    await expect(stockTransferService.save(admin, input({ toDepartmentId: MAIN }))).rejects.toMatchObject({ status: 400, message: "Choose a different store to send to." });
    expect(stock.getStockableDepartment).not.toHaveBeenCalled();
    expect(lockSpy).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses a department that is not an active store of this campus BEFORE any lock (a lock would create a stock row)", async () => {
    await expect(stockTransferService.save(admin, input({ toDepartmentId: 99 }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/active store of this campus to send to/) });
    await expect(stockTransferService.save(admin, input({ fromDepartmentId: 99 }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/active store of this campus to send from/) });
    expect(lockSpy).not.toHaveBeenCalled();
    expect(stock.getBatchForUpdate).not.toHaveBeenCalled();
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses a batch that does not exist as Batch not found, and writes nothing", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 404, quantity: 1 }] }))).rejects.toMatchObject({ code: "BATCH_NOT_FOUND", status: 404, message: "Batch not found." });
    expect(stock.getStockForUpdate).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses a quantity above what the source holds, naming the item, batch and unit", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 51 }] }))).rejects.toMatchObject({
      status: 400,
      message: "Paracetamol, batch B1: only 50 TAB in Main store (51 entered).",
    });
    noDocumentWritten();
    expect(outSpy).not.toHaveBeenCalled();
  });

  it("refuses a batch the source store does not hold at all (0 on hand)", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 1 }], fromDepartmentId: WARD, toDepartmentId: MAIN }))).resolves.toMatchObject({ id: TRANSFER_ID });
    onHand[key(5, WARD)] = undefined;
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 5, quantity: 1 }], fromDepartmentId: WARD, toDepartmentId: MAIN, requestId: "55555555-5555-4555-8555-555555555555" }))).rejects.toMatchObject({
      status: 400,
      message: "Amoxicillin, batch B3: only 0 CAP in Ward store (1 entered).",
    });
  });

  it("refuses an expired batch (it is written off instead), even when the store holds enough", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 6, quantity: 1 }] }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/^Ibuprofen, batch B2: This batch has expired and cannot be transferred/),
    });
    noDocumentWritten();
    expect(outSpy).not.toHaveBeenCalled();
  });

  it("refuses one bad line of several, and moves nothing of the good ones", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 1 }, { batchId: 6, quantity: 1 }] }))).rejects.toMatchObject({ status: 400 });
    noDocumentWritten();
    expect(outSpy).not.toHaveBeenCalled();
  });

  it("refuses the same batch twice in one transfer, before any lock", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 1 }, { batchId: 9, quantity: 2 }] }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/on the transfer twice/),
    });
    expect(lockSpy).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses a transfer date in the future", async () => {
    await expect(stockTransferService.save(admin, input({ transferDate: addDays(today, 1) }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/future/) });
    expect(lockSpy).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses a malformed payload before any read", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [] }))).rejects.toBeTruthy();
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 9, quantity: 0 }] }))).rejects.toBeTruthy();
    await expect(stockTransferService.save(admin, input({ requestId: "nope" }))).rejects.toBeTruthy();
    expect(repo.findTransferByRequestId).not.toHaveBeenCalled();
    nothingWritten();
  });
});

describe("stockTransferService.save: repeats", () => {
  it("returns the transfer already made for a repeated requestId and writes nothing (looked up inside the transaction)", async () => {
    repo.findTransferByRequestId.mockResolvedValue(transferRow());
    const result = await stockTransferService.save(admin, input());
    expect(result).toEqual({ id: TRANSFER_ID, transferNo: "ST0000080", lineCount: 1, replay: true });
    expect(repo.findTransferByRequestId).toHaveBeenCalledWith(1, REQUEST, TX);
    expect(stock.getStockableDepartment).not.toHaveBeenCalled();
    expect(lockSpy).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("returns the transfer a racing click made when the request key's unique index refuses this one (looked up outside the transaction)", async () => {
    repo.insertTransfer.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    repo.findTransferByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(transferRow());
    expect(await stockTransferService.save(admin, input())).toEqual({ id: TRANSFER_ID, transferNo: "ST0000080", lineCount: 1, replay: true });
    expect(repo.findTransferByRequestId).toHaveBeenLastCalledWith(1, REQUEST);
    // The one insert the unique index refused (rolled back); nothing after it.
    expect(repo.insertTransfer).toHaveBeenCalledTimes(1);
    expect(repo.insertTransferLine).not.toHaveBeenCalled();
    expect(stock.setStockQuantity).not.toHaveBeenCalled();
    expect(stock.insertLedger).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a duplicate key with nothing under the request key is a 409", async () => {
    repo.insertTransfer.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(stockTransferService.save(admin, input())).rejects.toMatchObject({ status: 409 });
  });

  it("a double submit that found the stock already moved (400) returns the transfer its twin made", async () => {
    onHand[key(9, MAIN)] = 1; // the twin took it
    repo.findTransferByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(transferRow());
    expect(await stockTransferService.save(admin, input())).toMatchObject({ id: TRANSFER_ID, replay: true });
    expect(repo.findTransferByRequestId).toHaveBeenCalledTimes(2);
    expect(repo.findTransferByRequestId).toHaveBeenLastCalledWith(1, REQUEST);
    noDocumentWritten();
  });

  it("the same on a 409 refusal inside the transaction", async () => {
    numberingService.issue.mockRejectedValue(errors.conflict("Number series busy."));
    repo.findTransferByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(transferRow());
    expect(await stockTransferService.save(admin, input())).toMatchObject({ id: TRANSFER_ID, replay: true });
    noDocumentWritten();
  });

  it("a 400 refusal with no transfer under the request key is still the refusal", async () => {
    onHand[key(9, MAIN)] = 1;
    await expect(stockTransferService.save(admin, input())).rejects.toMatchObject({ status: 400 });
    expect(repo.findTransferByRequestId).toHaveBeenCalledTimes(2);
  });

  it("a 404 (batch not found) does not look the request key up again", async () => {
    await expect(stockTransferService.save(admin, input({ lines: [{ batchId: 404, quantity: 1 }] }))).rejects.toMatchObject({ status: 404 });
    expect(repo.findTransferByRequestId).toHaveBeenCalledTimes(1);
  });
});
