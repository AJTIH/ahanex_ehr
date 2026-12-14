import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The pharmacy sale return service with its repository, the stock service and the numbering service mocked. The repository is a small stateful
// fake: what a return inserts is what the next return's FOR SHARE sum sees, so partial-then-closing returns run through the real rules.

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/mysql", () => ({ db: { pool: true } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/inventory/services/stockService", () => ({ stockService: { lockStoreBatches: vi.fn(), restore: vi.fn() } }));
vi.mock("@/features/purchase/repositories/purchaseOrderRepository", () => ({ getCampusTax: vi.fn() }));
vi.mock("@/features/pharmacy/repositories/pharmacySaleReturnRepository", () => ({
  lockSale: vi.fn(),
  getSaleForReturn: vi.fn(),
  getSaleLinesForReturn: vi.fn(),
  sumReturnedBySaleLine: vi.fn(),
  sumReturnsCreditedForSale: vi.fn(),
  listReturnableSales: vi.fn(),
  insertReturn: vi.fn(),
  insertReturnLine: vi.fn(),
  insertRefundForReturn: vi.fn(),
  getReturn: vi.fn(),
  findReturnByRequestId: vi.fn(),
  listReturns: vi.fn(),
}));

const repo = await import("@/features/pharmacy/repositories/pharmacySaleReturnRepository");
const poRepo = await import("@/features/purchase/repositories/purchaseOrderRepository");
const { stockService } = await import("@/features/inventory/services/stockService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { pharmacySaleReturnService } = await import("@/features/pharmacy/services/pharmacySaleReturnService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays, toPaise, fromPaise } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const RIGHTS = ["PHARM.RETURN.ACCESS", "PHARM.RETURN.VIEW", "PHARM.RETURN.ADD", "PHARM.RETURN.PRINT"];
const clerk = makeActor({ permissions: RIGHTS });
const withRefund = makeActor({ permissions: [...RIGHTS, "PHARM.REFUND.ADD"] });
const REQUEST = "44444444-4444-4444-8444-444444444444";
const STORE = 7;
const SALE_ID = 80;
const RETURN_ID = 90;

const saleHeader = (extra = {}) => ({
  id: SALE_ID,
  campusId: 1,
  departmentId: STORE,
  saleNo: "PS0000080",
  saleDate: addDays(today, -3),
  saleType: "COUNTER",
  patientId: null,
  uhid: null,
  partyName: "Counter customer",
  status: "ACTIVE",
  totalAmount: "162.00", // line A 112.00 (100.00 + 12.00 tax) + line B 50.00
  cgstTotal: "6.00",
  sgstTotal: "6.00",
  paidAmount: "162.00",
  refundedAmount: "0.00",
  createdAt: new Date().toISOString(),
  ...extra,
});
// Line A: 10 sold, taxable 100.00, CGST 6.00, SGST 6.00 (batch 9). Line B: 5 sold, taxable 50.00, no tax (batch 8, a LOWER batch id).
const lineA = (extra = {}) => ({ id: 201, lineNo: 1, itemId: 4, batchId: 9, itemCode: "PARA", itemName: "Paracetamol", batchNo: "B1", expiryDate: addDays(today, 200), quantity: 10, rate: "11.20", netAmount: "100.00", gstRate: "12.00", taxableAmount: "100.00", cgstAmount: "6.00", sgstAmount: "6.00", ...extra });
const lineB = (extra = {}) => ({ id: 202, lineNo: 2, itemId: 5, batchId: 8, itemCode: "IBU", itemName: "Ibuprofen", batchNo: "B2", expiryDate: addDays(today, -5), quantity: 5, rate: "10.00", netAmount: "50.00", gstRate: "0.00", taxableAmount: "50.00", cgstAmount: "0.00", sgstAmount: "0.00", ...extra });
const returnRow = (extra = {}) => ({ id: RETURN_ID, campusId: 1, departmentId: STORE, saleId: SALE_ID, saleNo: "PS0000080", returnNo: "CN0000090", totalAmount: "45.00", lineCount: 1, requestId: REQUEST, ...extra });
const input = (extra = {}) => ({ saleId: SALE_ID, returnDate: today, reason: "Wrong medicine", lines: [{ saleLineId: 201, quantity: 4 }], requestId: REQUEST, ...extra });

let returned; // sale line id -> {quantity, taxable, cgst, sgst} (what earlier returns took)
let calls; // order of the calls that matter
let inserted; // line totals (paise) of every return line saved, for the exact credit sum

const paise = (v) => Math.round(Number(v) * 100);
const zero = () => ({ quantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00" });

beforeEach(() => {
  vi.clearAllMocks();
  returned = new Map();
  inserted = [];
  calls = [];
  repo.lockSale.mockImplementation(async (_c, id, campusId) => {
    calls.push("lockSale");
    return id === SALE_ID && campusId === 1;
  });
  repo.findReturnByRequestId.mockImplementation(async () => {
    calls.push("findReturn");
    return null;
  });
  repo.getSaleForReturn.mockImplementation(async (_c, id, campusId) => (id === SALE_ID && campusId === 1 ? saleHeader() : null));
  repo.getSaleLinesForReturn.mockResolvedValue([lineA(), lineB()]);
  repo.sumReturnedBySaleLine.mockImplementation(async (_c, _sale, ids) => {
    calls.push("sum");
    return new Map(ids.map((id) => [id, returned.get(id) ?? zero()]));
  });
  repo.sumReturnsCreditedForSale.mockImplementation(async () => fromPaise(inserted.reduce((t, p) => t + p, 0)));
  repo.insertReturn.mockImplementation(async () => {
    calls.push("insertReturn");
    return RETURN_ID;
  });
  repo.insertReturnLine.mockImplementation(async (_c, d) => {
    const before = returned.get(d.saleLineId) ?? zero();
    returned.set(d.saleLineId, {
      quantity: before.quantity + d.quantity,
      taxable: fromPaise(paise(before.taxable) + paise(d.taxableAmount)),
      cgst: fromPaise(paise(before.cgst) + paise(d.cgstAmount)),
      sgst: fromPaise(paise(before.sgst) + paise(d.sgstAmount)),
    });
    inserted.push(paise(d.lineTotal));
    return 1;
  });
  repo.insertRefundForReturn.mockResolvedValue(55);
  repo.getReturn.mockImplementation(async (_c, id, campusId) => (id === RETURN_ID && campusId === 1 ? { ...returnRow(), cgstTotal: "2.40", sgstTotal: "2.40", taxableTotal: "40.00", roundOff: "0.20", reason: "Wrong medicine", refundedAmount: "0.00", lines: [] } : null));
  repo.listReturns.mockResolvedValue({ rows: [], total: 0 });
  repo.listReturnableSales.mockResolvedValue([saleHeader()]);
  poRepo.getCampusTax.mockResolvedValue({ name: "Clinic", stateCode: "32", gstin: "32BBBBB0000B1Z5" });
  stockService.lockStoreBatches.mockImplementation(async () => {
    calls.push("lockBatches");
    return new Map();
  });
  stockService.restore.mockImplementation(async () => {
    calls.push("restore");
    return 1;
  });
  numberingService.issue.mockImplementation(async () => {
    calls.push("number");
    return { number: 90, formatted: "CN0000090" };
  });
});

const nothingWritten = () => {
  expect(numberingService.issue).not.toHaveBeenCalled();
  expect(repo.lockSale).not.toHaveBeenCalled();
  expect(repo.insertReturn).not.toHaveBeenCalled();
  expect(stockService.restore).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
// After a refusal inside the transaction (the number may have been issued and rolled back): no document, stock or audit row.
const noDocumentWritten = () => {
  expect(repo.insertReturn).not.toHaveBeenCalled();
  expect(repo.insertReturnLine).not.toHaveBeenCalled();
  expect(stockService.restore).not.toHaveBeenCalled();
  expect(repo.insertRefundForReturn).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

authorizationCases({ name: "pharmacySaleReturnService.formOptions", right: "PHARM.RETURN.ADD", call: (a) => pharmacySaleReturnService.formOptions(a), untouched: () => expect(repo.listReturnableSales).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacySaleReturnService.saleForReturn", right: "PHARM.RETURN.ADD", call: (a) => pharmacySaleReturnService.saleForReturn(a, SALE_ID), untouched: () => expect(repo.getSaleForReturn).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacySaleReturnService.save", right: "PHARM.RETURN.ADD", call: (a) => pharmacySaleReturnService.save(a, input()), untouched: nothingWritten });
authorizationCases({ name: "pharmacySaleReturnService.listRecent", right: "PHARM.RETURN.VIEW", call: (a) => pharmacySaleReturnService.listRecent(a, {}), untouched: () => expect(repo.listReturns).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacySaleReturnService.get", right: "PHARM.RETURN.VIEW", call: (a) => pharmacySaleReturnService.get(a, RETURN_ID), untouched: () => expect(repo.getReturn).not.toHaveBeenCalled() });
authorizationCases({ name: "pharmacySaleReturnService.document", right: "PHARM.RETURN.PRINT", call: (a) => pharmacySaleReturnService.document(a, RETURN_ID), untouched: () => expect(repo.getReturn).not.toHaveBeenCalled() });

describe("pharmacySaleReturnService: other pharmacy rights do not open it", () => {
  it("a sales-desk user without the return right is refused", async () => {
    const desk = makeActor({ permissions: ["PHARM.ACCESS", "PHARM.ADD", "PHARM.VIEW", "PHARM.REFUND.ADD"] });
    await expect(pharmacySaleReturnService.save(desk, input())).rejects.toMatchObject({ status: 403 });
    nothingWritten();
  });
});

describe("save", () => {
  it("posts one credit note: header, lines, stock back into the SALE's store, audit - all in the transaction", async () => {
    const result = await pharmacySaleReturnService.save(clerk, input());
    // 4 of 10: taxable 40.00, CGST 2.40, SGST 2.40 = 44.80, rounded to 45.00 (round-off 0.20).
    expect(result).toEqual({ id: RETURN_ID, returnNo: "CN0000090", totalAmount: "45.00", lineCount: 1, refund: null });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "SALE_CREDIT_NOTE" });
    expect(repo.insertReturn).toHaveBeenCalledWith(TX, expect.objectContaining({ campusId: 1, departmentId: STORE, saleId: SALE_ID, returnNo: "CN0000090", returnDate: today, reason: "Wrong medicine", taxableTotal: "40.00", cgstTotal: "2.40", sgstTotal: "2.40", roundOff: "0.20", totalAmount: "45.00", requestId: REQUEST, createdBy: clerk.id }));
    expect(repo.insertReturnLine).toHaveBeenCalledWith(TX, expect.objectContaining({ returnId: RETURN_ID, lineNo: 1, saleLineId: 201, itemId: 4, batchId: 9, quantity: 4, taxableAmount: "40.00", cgstAmount: "2.40", sgstAmount: "2.40", lineTotal: "44.80" }));
    // The stock goes back to the sale's own store, with the sale-return ledger source.
    expect(stockService.restore).toHaveBeenCalledWith(TX, clerk, { batchId: 9, departmentId: STORE, quantity: 4, reason: "Sale return CN0000090", sourceType: "PHARMACY_SALE_RETURN", sourceId: RETURN_ID });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SALE_RETURN_CREATED", entityType: "pharmacy_sale_returns", entityId: RETURN_ID, actorUserId: clerk.id }), TX);
    expect(repo.insertRefundForReturn).not.toHaveBeenCalled();
  });

  it("audits ids and totals only (no secrets, no patient details)", async () => {
    await pharmacySaleReturnService.save(clerk, input());
    const entry = auditService.record.mock.calls[0][0];
    expect(Object.keys(entry.newValues).sort()).toEqual(["departmentId", "lineCount", "refundAmount", "returnDate", "returnNo", "saleId", "taxableTotal", "totalAmount"]);
  });

  it("takes the locks in the order: sale, request key, batches, credit note number, sum, header, stock", async () => {
    await pharmacySaleReturnService.save(clerk, input());
    expect(calls).toEqual(["lockSale", "findReturn", "lockBatches", "number", "sum", "insertReturn", "restore"]);
    expect(calls.indexOf("number")).toBeLessThan(calls.indexOf("sum"));
  });

  it("locks the batches of the sale's store and puts stock back in batch id order whatever order the form lists them", async () => {
    await pharmacySaleReturnService.save(
      clerk,
      input({
        lines: [
          { saleLineId: 201, quantity: 1 },
          { saleLineId: 202, quantity: 2 },
        ],
      }),
    );
    expect(stockService.lockStoreBatches).toHaveBeenCalledWith(TX, clerk, [
      { batchId: 9, departmentId: STORE },
      { batchId: 8, departmentId: STORE },
    ]);
    expect(stockService.restore.mock.calls.map((c) => c[2].batchId)).toEqual([8, 9]);
    // Lines keep the form's order on the document.
    expect(repo.insertReturnLine.mock.calls.map((c) => [c[1].lineNo, c[1].saleLineId])).toEqual([
      [1, 201],
      [2, 202],
    ]);
  });

  it("an expired batch can be returned to stock", async () => {
    await pharmacySaleReturnService.save(clerk, input({ lines: [{ saleLineId: 202, quantity: 5 }] })); // batch 8 expired five days ago
    expect(stockService.restore).toHaveBeenCalledWith(TX, clerk, expect.objectContaining({ batchId: 8, quantity: 5 }));
  });

  it("a partial return and then the closing return credit the sale line to the paisa", async () => {
    const first = await pharmacySaleReturnService.save(clerk, input({ lines: [{ saleLineId: 201, quantity: 4 }], requestId: "55555555-5555-4555-8555-555555555551" }));
    expect(first.totalAmount).toBe("45.00");
    const second = await pharmacySaleReturnService.save(clerk, input({ lines: [{ saleLineId: 201, quantity: 6 }], requestId: "55555555-5555-4555-8555-555555555552" }));
    // The closing 6: 60.00 + 3.60 + 3.60 = 67.20, rounded to 67.00 (round-off -0.20).
    expect(second.totalAmount).toBe("67.00");
    expect(repo.insertReturnLine).toHaveBeenLastCalledWith(TX, expect.objectContaining({ quantity: 6, taxableAmount: "60.00", cgstAmount: "3.60", sgstAmount: "3.60", lineTotal: "67.20" }));
    expect(returned.get(201)).toEqual({ quantity: 10, taxable: "100.00", cgst: "6.00", sgst: "6.00" });
    expect(inserted.reduce((t, p) => t + p, 0)).toBe(11200); // the line's own 112.00
  });

  it("refuses to return more than is left (earlier returns counted), writes no document", async () => {
    returned.set(201, { quantity: 8, taxable: "80.00", cgst: "4.80", sgst: "4.80" });
    await expect(pharmacySaleReturnService.save(clerk, input({ lines: [{ saleLineId: 201, quantity: 3 }] }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Paracetamol, batch B1: only 2 still to return \(3 entered\)/) });
    noDocumentWritten();
    await expect(pharmacySaleReturnService.save(clerk, input({ lines: [{ saleLineId: 201, quantity: 11 }] }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only 2 still to return/) });
  });

  it("refuses a line that is not a line of this sale", async () => {
    await expect(pharmacySaleReturnService.save(clerk, input({ lines: [{ saleLineId: 999, quantity: 1 }] }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not a line of this sale/) });
    noDocumentWritten();
  });

  it("refuses a cancelled sale", async () => {
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ status: "CANCELLED" }));
    await expect(pharmacySaleReturnService.save(clerk, input())).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/cancelled sale cannot be returned/) });
    expect(numberingService.issue).not.toHaveBeenCalled();
    noDocumentWritten();
  });

  it("refuses a return dated before the sale", async () => {
    await expect(pharmacySaleReturnService.save(clerk, input({ returnDate: addDays(today, -4) }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/before the sale date/) });
    noDocumentWritten();
  });

  it("another campus's sale does not exist for this user (404) and nothing is locked", async () => {
    const other = makeActor({ permissions: RIGHTS, campusId: 2 });
    await expect(pharmacySaleReturnService.save(other, input())).rejects.toMatchObject({ code: "SALE_NOT_FOUND", status: 404 });
    expect(stockService.lockStoreBatches).not.toHaveBeenCalled();
    expect(numberingService.issue).not.toHaveBeenCalled();
    noDocumentWritten();
  });

  it("a deadlock or lock wait timeout is a friendly 409 (STOCK_BUSY), never a 500", async () => {
    stockService.lockStoreBatches.mockRejectedValueOnce(Object.assign(new Error("Deadlock found when trying to get lock"), { code: "ER_LOCK_DEADLOCK", errno: 1213 }));
    await expect(pharmacySaleReturnService.save(clerk, input())).rejects.toMatchObject({ code: "STOCK_BUSY", status: 409, message: "The stock was busy with another entry. Please save again." });
    stockService.lockStoreBatches.mockRejectedValueOnce(Object.assign(new Error("Lock wait timeout exceeded"), { code: "ER_LOCK_WAIT_TIMEOUT", errno: 1205 }));
    await expect(pharmacySaleReturnService.save(clerk, input())).rejects.toMatchObject({ code: "STOCK_BUSY", status: 409 });
  });

  it("a repeated request key returns the credit note already made and writes nothing", async () => {
    repo.findReturnByRequestId.mockResolvedValue(returnRow());
    const result = await pharmacySaleReturnService.save(clerk, input());
    expect(result).toEqual({ id: RETURN_ID, returnNo: "CN0000090", totalAmount: "45.00", lineCount: 1, refund: null, replay: true });
    expect(numberingService.issue).not.toHaveBeenCalled();
    expect(stockService.lockStoreBatches).not.toHaveBeenCalled();
    noDocumentWritten();
  });

  it("a replayed refund-now save reports the money the first save gave back", async () => {
    repo.findReturnByRequestId.mockResolvedValue(returnRow({ refundedAmount: "44.80" }));
    const result = await pharmacySaleReturnService.save(clerk, input());
    expect(result).toMatchObject({ id: RETURN_ID, replay: true, refund: { id: null, amount: "44.80", mode: null } });
    expect(repo.insertRefundForReturn).not.toHaveBeenCalled();
  });

  it("a double submit that lost the race (refused as 'nothing left') is reported as the replay it is", async () => {
    returned.set(201, { quantity: 10, taxable: "100.00", cgst: "6.00", sgst: "6.00" });
    repo.findReturnByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(returnRow());
    expect(await pharmacySaleReturnService.save(clerk, input())).toMatchObject({ id: RETURN_ID, replay: true });
    expect(repo.findReturnByRequestId).toHaveBeenLastCalledWith({ pool: true }, 1, REQUEST);
  });

  it("a duplicate key from two clicks racing is the replay, or a 409 when nothing is under the key", async () => {
    repo.insertReturn.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    repo.findReturnByRequestId.mockResolvedValueOnce(null).mockResolvedValueOnce(returnRow());
    expect(await pharmacySaleReturnService.save(clerk, input())).toMatchObject({ id: RETURN_ID, replay: true });
    repo.findReturnByRequestId.mockResolvedValue(null);
    await expect(pharmacySaleReturnService.save(clerk, input())).rejects.toMatchObject({ status: 409 });
  });
});

describe("a sale whose lines do not add up to its total (pre-GST with a whole-sale discount)", () => {
  const MESSAGE = "This sale was made before GST with a whole-sale discount and cannot be returned here. Cancel it or ask an administrator.";
  const odd = () => saleHeader({ linesTotal: "170.00" }); // lines sum to 170.00, the sale total is 162.00 (the bill discount was never inside the lines)

  it("save refuses with 409 SALE_NOT_RETURNABLE before any number, stock or document", async () => {
    repo.getSaleForReturn.mockResolvedValue(odd());
    await expect(pharmacySaleReturnService.save(clerk, input())).rejects.toMatchObject({ code: "SALE_NOT_RETURNABLE", status: 409, message: MESSAGE });
    expect(numberingService.issue).not.toHaveBeenCalled();
    expect(stockService.lockStoreBatches).not.toHaveBeenCalled();
    noDocumentWritten();
  });

  it("saleForReturn refuses the same way, and a sale whose lines add up (or a taxed one) is fine", async () => {
    repo.getSaleForReturn.mockResolvedValue(odd());
    await expect(pharmacySaleReturnService.saleForReturn(clerk, SALE_ID)).rejects.toMatchObject({ code: "SALE_NOT_RETURNABLE", status: 409 });
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ linesTotal: "162.00" }));
    await expect(pharmacySaleReturnService.saleForReturn(clerk, SALE_ID)).resolves.toBeDefined();
  });

  it("the picker lists it with the reason (disabled) and the others without one", async () => {
    repo.listReturnableSales.mockResolvedValue([saleHeader({ id: 81, linesTotal: "170.00" }), saleHeader()]);
    const o = await pharmacySaleReturnService.formOptions(clerk);
    expect(o.sales.map((x) => [x.id, x.notReturnableReason])).toEqual([[81, MESSAGE], [80, null]]);
  });
});

describe("save: refund now", () => {
  it("giving the money back at once needs the refund right as well, and nothing is written without it", async () => {
    await expect(pharmacySaleReturnService.save(clerk, input({ refundNow: { mode: "CASH" } }))).rejects.toMatchObject({ status: 403 });
    nothingWritten();
  });

  it("refunds the credit exactly when the sale was paid in full (face value 45.00 capped at the exact credit 44.80)", async () => {
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ totalAmount: "112.00", paidAmount: "112.00" }));
    const result = await pharmacySaleReturnService.save(withRefund, input({ refundNow: { mode: "UPI", reference: "U123" } }));
    expect(repo.insertRefundForReturn).toHaveBeenCalledWith(TX, { campusId: 1, saleId: SALE_ID, returnId: RETURN_ID, amount: "44.80", mode: "UPI", reference: "U123", refundedBy: withRefund.id });
    expect(result.refund).toEqual({ id: 55, amount: "44.80", mode: "UPI" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PHARMACY_REFUND_GIVEN", entityType: "pharmacy_refunds", entityId: 55 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SALE_RETURN_CREATED", entityId: RETURN_ID }), TX);
  });

  it("is capped at what the sale owes: part-paid sale (paid 100 of 112, credit 44.80 -> only 32.80 is owed)", async () => {
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ totalAmount: "112.00", paidAmount: "100.00" }));
    const result = await pharmacySaleReturnService.save(withRefund, input({ refundNow: { mode: "CASH" } }));
    expect(result.refund.amount).toBe("32.80");
    expect(repo.insertRefundForReturn).toHaveBeenCalledWith(TX, expect.objectContaining({ amount: "32.80" }));
  });

  it("counts what was already given back, and writes no refund row when nothing is owed", async () => {
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ totalAmount: "112.00", paidAmount: "20.00" })); // 20 - (112 - 44.80) < 0
    const result = await pharmacySaleReturnService.save(withRefund, input({ refundNow: { mode: "CASH" } }));
    expect(result.refund).toBeNull();
    expect(repo.insertRefundForReturn).not.toHaveBeenCalled();
    expect(repo.insertReturn).toHaveBeenCalled(); // the return itself is still posted
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ totalAmount: "112.00", paidAmount: "112.00", refundedAmount: "112.00" }));
    expect((await pharmacySaleReturnService.save(withRefund, input({ refundNow: { mode: "CASH" }, requestId: "55555555-5555-4555-8555-555555555553" }))).refund).toBeNull();
  });

  it("uses the EXACT credit (not the rounded document total) to work out what is owed, this return included", async () => {
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ totalAmount: "112.00", paidAmount: "112.00" }));
    await pharmacySaleReturnService.save(withRefund, input({ refundNow: { mode: "CASH" } }));
    expect(repo.sumReturnsCreditedForSale).toHaveBeenCalledWith(TX, SALE_ID);
    expect(toPaise(repo.insertRefundForReturn.mock.calls[0][1].amount)).toBe(4480); // not 4500
  });

  it("refund details are checked by the schema (UPI needs a reference)", async () => {
    await expect(pharmacySaleReturnService.save(withRefund, input({ refundNow: { mode: "UPI" } }))).rejects.toBeTruthy();
    nothingWritten();
  });
});

describe("formOptions / saleForReturn", () => {
  it("lists the standing sales of the last year and says whether this user may refund", async () => {
    const o = await pharmacySaleReturnService.formOptions(clerk);
    expect(repo.listReturnableSales).toHaveBeenCalledWith({ pool: true }, 1, { from: addDays(today, -365), q: undefined });
    expect(o).toMatchObject({ today, canRefund: false, pickerDays: 365 });
    expect((await pharmacySaleReturnService.formOptions(withRefund, { q: " PS0000080 " })).canRefund).toBe(true);
    expect(repo.listReturnableSales).toHaveBeenLastCalledWith({ pool: true }, 1, { from: addDays(today, -365), q: "PS0000080" });
  });

  it("gives each line sold / returned / returnable and the figures the screen previews with", async () => {
    returned.set(201, { quantity: 4, taxable: "40.00", cgst: "2.40", sgst: "2.40" });
    const r = await pharmacySaleReturnService.saleForReturn(clerk, SALE_ID);
    expect(r.sale.saleNo).toBe("PS0000080");
    expect(r.lines.map((l) => [l.saleLineId, l.sold, l.returned, l.returnable])).toEqual([
      [201, 10, 4, 6],
      [202, 5, 0, 5],
    ]);
    expect(r.lines[0]).toMatchObject({ taxableAmount: "100.00", cgstAmount: "6.00", sgstAmount: "6.00", returnedBefore: { quantity: 4, taxable: "40.00", cgst: "2.40", sgst: "2.40" } });
    expect(r.money).toMatchObject({ paid: "162.00", refunded: "0.00" });
  });

  it("a fully returned sale gives lines with nothing returnable; a cancelled sale or another campus's sale is refused", async () => {
    returned.set(201, { quantity: 10, taxable: "100.00", cgst: "6.00", sgst: "6.00" });
    returned.set(202, { quantity: 5, taxable: "50.00", cgst: "0.00", sgst: "0.00" });
    expect((await pharmacySaleReturnService.saleForReturn(clerk, SALE_ID)).lines.every((l) => l.returnable === 0)).toBe(true);
    repo.getSaleForReturn.mockResolvedValue(saleHeader({ status: "CANCELLED" }));
    await expect(pharmacySaleReturnService.saleForReturn(clerk, SALE_ID)).rejects.toMatchObject({ status: 400 });
    repo.getSaleForReturn.mockResolvedValueOnce(null); // the repository is campus-scoped: another campus's sale is simply not found
    await expect(pharmacySaleReturnService.saleForReturn(makeActor({ permissions: RIGHTS, campusId: 2 }), SALE_ID)).rejects.toMatchObject({ code: "SALE_NOT_FOUND", status: 404 });
    await expect(pharmacySaleReturnService.saleForReturn(clerk, "abc")).rejects.toMatchObject({ code: "SALE_NOT_FOUND" });
  });
});

describe("listRecent / get / document", () => {
  it("defaults to the last 30 days, a whole page number, and the page size of the repository", async () => {
    const r = await pharmacySaleReturnService.listRecent(clerk, { page: "2" });
    expect(repo.listReturns).toHaveBeenCalledWith({ pool: true }, 1, { from: addDays(today, -30), to: today, q: undefined, page: 2 });
    expect(r).toMatchObject({ page: 2, pageSize: 25, from: addDays(today, -30), to: today });
    expect((await pharmacySaleReturnService.listRecent(clerk, { page: "1.5" })).page).toBe(1);
    await expect(pharmacySaleReturnService.listRecent(clerk, { from: today, to: addDays(today, -1) })).rejects.toMatchObject({ status: 400 });
    // At most 366 days: 366 is allowed, 367 is refused and reads nothing.
    await expect(pharmacySaleReturnService.listRecent(clerk, { from: addDays(today, -366), to: today })).resolves.toBeDefined();
    repo.listReturns.mockClear();
    await expect(pharmacySaleReturnService.listRecent(clerk, { from: addDays(today, -367), to: today })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/at most 366 days/) });
    expect(repo.listReturns).not.toHaveBeenCalled();
  });

  it("gets a return of this campus only", async () => {
    expect((await pharmacySaleReturnService.get(clerk, RETURN_ID)).saleReturn.returnNo).toBe("CN0000090");
    await expect(pharmacySaleReturnService.get(makeActor({ permissions: RIGHTS, campusId: 2 }), RETURN_ID)).rejects.toMatchObject({ code: "SALE_RETURN_NOT_FOUND", status: 404 });
    await expect(pharmacySaleReturnService.get(clerk, "x")).rejects.toMatchObject({ status: 404 });
  });

  it("builds the credit note print and audits the print", async () => {
    const doc = await pharmacySaleReturnService.document(clerk, RETURN_ID);
    expect(doc).toMatchObject({ clinic: { name: "Clinic" }, sale: { saleNo: "PS0000080" }, totals: { taxable: "40.00", roundOff: "0.20", total: "45.00" }, reason: "Wrong medicine", refund: { amount: "0.00" } });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SALE_RETURN_PRINTED", entityId: RETURN_ID }), TX);
  });
});
