// Purchase returns through the real service, repositories, stock service and schema (plan-purchase-slice3-return-transfer, Task 4, Step 3):
// (a) a partial then a full return of a receipt line with free quantity: store stock and ledger, and the two debit notes together credit exactly
// the line's taxable and tax (Review Focus 2); (b) two returns of 6 of a line of 10 at the same moment: exactly one succeeds, stock never below
// zero (Review Focus 1); (c) a return larger than the store holds (stock sold meanwhile) is refused; (d) an expired batch can be returned;
// (e) a replay writes nothing, and a double submit of one request key at the same moment makes one return; (f) another campus's receipt is
// not found. Not run by the agent: `npm run test:integration -- purchase-return` (needs migration 0151 in chams_test).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { purchaseReturnService } from "@/features/purchase/services/purchaseReturnService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { ipActor, mainDepartmentId } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

// A short unique code for the narrow columns (item code 15, supplier / category code 10, batch no 40).
let seq = 0;
const short = (prefix, max = 10) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, max).toUpperCase();

async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

const today = todayInClinic();
const expiry = addDays(today, 400);

let campus;
let actor;
let store;
let supplierId;
let categoryId;

beforeAll(async () => {
  campus = await campusId();
  // ADMIN holds PUR.GRN.* and (0151) PUR.RETURN.*.
  actor = await ipActor("ADMIN");
  store = await mainDepartmentId(campus);
  // The clinic and the supplier are in the same state: CGST + SGST.
  await db.execute("UPDATE campuses SET state_code = '32' WHERE id = ?", [campus]);
  supplierId = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [campus, short("S"), unique("Return supplier")]);
  categoryId = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("Return category")]);
});

// A fresh item received direct into the Main store (the store mapped to Purchase): `quantity` billed at 10.00 + `freeQuantity` free, GST 12%
// intra-state, so the line is taxable 100.00 / CGST 6.00 / SGST 6.00 for 10 billed. Returns the receipt, its one line, the batch and the item.
async function received({ quantity = 10, freeQuantity = 0 } = {}) {
  const itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M", 15), unique("Return item"), categoryId]);
  const receipt = await goodsReceiptService.receive(actor, {
    receiptType: "DIRECT",
    poId: null,
    supplierId,
    supplierInvoiceNo: unique("RINV").slice(0, 40),
    invoiceDate: today,
    departmentId: null,
    notes: null,
    lines: [{ poLineId: null, itemId, batchNo: short("RB", 20), expiryDate: expiry, quantity, freeQuantity, unitCost: "10", discountPercent: "0", gstRate: "12", mrp: "15" }],
    requestId: randomUUID(),
  });
  const line = await one("SELECT id, batch_id, taxable_amount, cgst_amount, sgst_amount, igst_amount FROM purchase_receipt_lines WHERE receipt_id = ?", [receipt.id]);
  return { receiptId: receipt.id, receiptLineId: Number(line.id), batchId: Number(line.batch_id), itemId, line };
}

const returnOf = (receiptId, lines, extra = {}) => ({
  receiptId,
  returnDate: today,
  supplierCreditNoteNo: null,
  reason: "Damaged in transit",
  lines,
  requestId: randomUUID(),
  ...extra,
});

const heldInStore = async (batchId) => Number((await one("SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM department_stock WHERE batch_id = ? AND department_id = ?", [batchId, store])).q);
const ledgerSum = async (batchId) => Number((await one("SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_ledger WHERE batch_id = ? AND department_id = ?", [batchId, store])).q);
const returnsOfReceipt = async (receiptId) => Number((await one("SELECT COUNT(*) AS n FROM purchase_returns WHERE receipt_id = ?", [receiptId])).n);
const paise = (v) => Math.round(Number(v) * 100);

describe("purchase return: free-first credit over a partial and a full return", () => {
  it("(a) 5 then 7 of a line of 10 + 2 free: stock 12 -> 7 -> 0, ledger PURCHASE_RETURN rows, and the two notes credit the line exactly", async () => {
    const { receiptId, receiptLineId, batchId, line } = await received({ quantity: 10, freeQuantity: 2 });
    expect(await heldInStore(batchId)).toBe(12);

    // The screen's view before any return.
    const before = await purchaseReturnService.receiptForReturn(actor, receiptId);
    expect(before.lines[0]).toMatchObject({ receiptLineId, received: 12, returned: 0, onHand: 12, returnable: 12 });

    // First: 5 back = the 2 free (no credit) + 3 credited at 10.00 -> 30.00, CGST 1.80, SGST 1.80, total 33.60 rounded to 34.00.
    const first = await purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 5 }]));
    expect(first).toMatchObject({ lineCount: 1, totalAmount: "34.00" });
    expect(first.returnNo).toBeTruthy();
    expect(await heldInStore(batchId)).toBe(7);
    const firstLedger = await one("SELECT movement_type, quantity, balance_after, source_type, source_id FROM stock_ledger WHERE source_type = 'PURCHASE_RETURN' AND source_id = ? AND batch_id = ?", [first.id, batchId]);
    expect(firstLedger).toMatchObject({ movement_type: "PURCHASE_RETURN", quantity: -5, balance_after: 7, source_type: "PURCHASE_RETURN" });
    const firstHeader = await one("SELECT receipt_id, supplier_id, department_id, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, discount_total FROM purchase_returns WHERE id = ?", [first.id]);
    expect(firstHeader).toMatchObject({ taxable_total: "30.00", cgst_total: "1.80", sgst_total: "1.80", igst_total: "0.00", round_off: "0.40", total_amount: "34.00", discount_total: "0.00" });
    expect(Number(firstHeader.receipt_id)).toBe(receiptId);
    expect(Number(firstHeader.supplier_id)).toBe(supplierId);
    expect(Number(firstHeader.department_id)).toBe(store);
    const firstLine = await one("SELECT quantity, credit_quantity, unit_cost, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total FROM purchase_return_lines WHERE return_id = ?", [first.id]);
    expect(firstLine).toMatchObject({ quantity: 5, credit_quantity: 3, unit_cost: "10.00", gst_rate: "12.00", taxable_amount: "30.00", cgst_amount: "1.80", sgst_amount: "1.80", igst_amount: "0.00", line_total: "33.60" });

    const middle = await purchaseReturnService.receiptForReturn(actor, receiptId);
    expect(middle.lines[0]).toMatchObject({ returned: 5, onHand: 7, returnable: 7, creditedBefore: { creditQuantity: 3, taxable: "30.00", cgst: "1.80", sgst: "1.80" } });

    // Second (closing): the last 7, all credited: what is left of the line, 70.00 / 4.20 / 4.20, total 78.40 rounded to 78.00.
    const second = await purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 7 }]));
    expect(second.totalAmount).toBe("78.00");
    expect(await heldInStore(batchId)).toBe(0);
    const secondLedger = await one("SELECT quantity, balance_after FROM stock_ledger WHERE source_type = 'PURCHASE_RETURN' AND source_id = ? AND batch_id = ?", [second.id, batchId]);
    expect(secondLedger).toMatchObject({ quantity: -7, balance_after: 0 });
    expect(await ledgerSum(batchId)).toBe(0);

    // Review Focus 2: the notes together credit exactly the receipt line's taxable and tax; credit units = the billed quantity.
    const sums = await one(
      `SELECT SUM(quantity) AS q, SUM(credit_quantity) AS c, SUM(taxable_amount) AS taxable, SUM(cgst_amount) AS cgst, SUM(sgst_amount) AS sgst, SUM(igst_amount) AS igst
         FROM purchase_return_lines WHERE receipt_line_id = ?`,
      [receiptLineId],
    );
    expect(Number(sums.q)).toBe(12);
    expect(Number(sums.c)).toBe(10);
    expect(paise(sums.taxable)).toBe(paise(line.taxable_amount));
    expect(paise(sums.cgst)).toBe(paise(line.cgst_amount));
    expect(paise(sums.sgst)).toBe(paise(line.sgst_amount));
    expect(paise(sums.igst)).toBe(paise(line.igst_amount));

    // Every header reconciles (the table's check holds it too).
    for (const id of [first.id, second.id]) {
      const h = await one("SELECT taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount FROM purchase_returns WHERE id = ?", [id]);
      expect(paise(h.taxable_total) + paise(h.cgst_total) + paise(h.sgst_total) + paise(h.igst_total) + paise(h.round_off)).toBe(paise(h.total_amount));
    }

    // Nothing is left to return.
    await expect(purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 1 }]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only 0 TAB still to return/) });

    const audit = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'purchase_returns' AND entity_id IN (?, ?) AND event_type = 'PURCHASE_RETURN_SAVED'", [first.id, second.id]);
    expect(Number(audit.n)).toBe(2);
  });
});

describe("purchase return: races and limits", () => {
  it("(b) two returns of 6 of a line of 10 at the same moment: exactly one succeeds, stock 4, never below zero", async () => {
    const { receiptId, receiptLineId, batchId } = await received({ quantity: 10 });
    const results = await Promise.allSettled([
      purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 6 }])),
      purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 6 }])),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toMatchObject({ status: 400, message: expect.stringMatching(/only 4 TAB still to return/) });
    expect(await heldInStore(batchId)).toBe(4);
    expect(await ledgerSum(batchId)).toBe(4);
    expect(await returnsOfReceipt(receiptId)).toBe(1);
    const negative = await one("SELECT COUNT(*) AS n FROM stock_ledger WHERE batch_id = ? AND balance_after < 0", [batchId]);
    expect(Number(negative.n)).toBe(0);
  });

  it("(c) refuses a return larger than the store holds now (stock sold meanwhile) and writes nothing", async () => {
    const { receiptId, receiptLineId, batchId } = await received({ quantity: 10 });
    // Stand-in for 7 units sold out of the store after the receipt (only the store's quantity matters to the return).
    await db.execute("UPDATE department_stock SET qty_on_hand = 3 WHERE batch_id = ? AND department_id = ?", [batchId, store]);
    await expect(purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 5 }]))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/only 3 TAB still to return \(5 entered\)/),
    });
    expect(await heldInStore(batchId)).toBe(3);
    expect(await returnsOfReceipt(receiptId)).toBe(0);
    // The 3 still held can go back.
    await purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 3 }]));
    expect(await heldInStore(batchId)).toBe(0);
  });

  it("(d) returns an expired batch", async () => {
    const { receiptId, receiptLineId, batchId } = await received({ quantity: 10 });
    await db.execute("UPDATE stock_batches SET expiry_date = ? WHERE id = ?", [addDays(today, -1), batchId]);
    const result = await purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 4 }]));
    expect(result.lineCount).toBe(1);
    expect(await heldInStore(batchId)).toBe(6);
  });
});

describe("purchase return: repeats and other campuses", () => {
  it("(e) a replay of the same request key returns the same return and writes nothing", async () => {
    const { receiptId, receiptLineId, batchId } = await received({ quantity: 10 });
    const data = returnOf(receiptId, [{ receiptLineId, quantity: 2 }]);
    const first = await purchaseReturnService.save(actor, data);
    const again = await purchaseReturnService.save(actor, data);
    expect(again).toMatchObject({ id: first.id, returnNo: first.returnNo, totalAmount: first.totalAmount, replay: true });
    expect(await heldInStore(batchId)).toBe(8);
    expect(await ledgerSum(batchId)).toBe(8);
    const rows = await one("SELECT COUNT(*) AS n FROM purchase_returns WHERE request_id = ?", [data.requestId]);
    expect(Number(rows.n)).toBe(1);
  });

  it("(e) two submits of one request key at the same moment make one return (a part and the full quantity)", async () => {
    for (const quantity of [3, 10]) {
      const { receiptId, receiptLineId, batchId } = await received({ quantity: 10 });
      const data = returnOf(receiptId, [{ receiptLineId, quantity }]);
      const [a, b] = await Promise.all([purchaseReturnService.save(actor, data), purchaseReturnService.save(actor, data)]);
      expect(a.id).toBe(b.id);
      expect(a.returnNo).toBe(b.returnNo);
      expect(await heldInStore(batchId)).toBe(10 - quantity);
      expect(await ledgerSum(batchId)).toBe(10 - quantity);
      expect(await returnsOfReceipt(receiptId)).toBe(1);
    }
  });

  it("(f) a user of another campus cannot see or return against this campus's receipt, nor read its return", async () => {
    const { receiptId, receiptLineId, batchId } = await received({ quantity: 10 });
    const made = await purchaseReturnService.save(actor, returnOf(receiptId, [{ receiptLineId, quantity: 1 }]));
    const otherCampus = await insert("INSERT INTO campuses (code, name) VALUES (?, 'Other campus')", [unique("CR").slice(0, 30)]);
    const other = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: otherCampus }), otherCampus);
    await expect(purchaseReturnService.receiptForReturn(other, receiptId)).rejects.toMatchObject({ code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
    await expect(purchaseReturnService.save(other, returnOf(receiptId, [{ receiptLineId, quantity: 1 }]))).rejects.toMatchObject({ code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
    await expect(purchaseReturnService.get(other, made.id)).rejects.toMatchObject({ code: "PURCHASE_RETURN_NOT_FOUND", status: 404 });
    expect(await heldInStore(batchId)).toBe(9);
    expect(await returnsOfReceipt(receiptId)).toBe(1);
  });
});
