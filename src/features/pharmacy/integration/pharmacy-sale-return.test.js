// Pharmacy sale returns through the real service, repositories, stock service and schema (plan-pharmacy-slice4-module-and-sale-return, Task 4):
// (a) a partial then a closing return of a sale line: stock goes back into the SALE's store, ledger rows PHARMACY_SALE_RETURN, and the two credit notes
// together credit exactly the line's taxable and tax; (b) a replay of one request key makes one return; (c) more than is left is refused; (d) cancel and
// edit are blocked once a sale has a return; (e) refund due after a return, and giving it back later; (f) refund now, linked to the return, capped by
// what the sale owes; (g) two returns of 6 of a line of 10 at the same moment: exactly one succeeds, stock never above what was sold; (h) a cancelled
// sale cannot be returned. Not run by the agent: `npm run test:integration -- pharmacy-sale-return` (needs migration 0152 in chams_test).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { ipActor, stockInto } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

let seq = 0;
const short = (prefix, max = 10) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, max).toUpperCase();
async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

const today = todayInClinic();
let campus;
let actor;
let categoryId;
let pharmacyStore;

beforeAll(async () => {
  campus = await campusId();
  // ADMIN holds PHARM.* and (0152) PHARM.RETURN.*.
  actor = await ipActor("ADMIN");
  categoryId = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("Sale return category")]);
  pharmacyStore = await storeMapService.resolveDepartment(undefined, actor, "PHARMACY");
});

// A fresh medicine (MRP 10.00, GST 12%) with `stock` in the pharmacy store, sold at the counter: `quantity` units, paid in full when `paid`.
// Sale line = taxable 10.00 x quantity, CGST 0.60 x quantity, SGST 0.60 x quantity. Returns the sale, its one line and the batch.
async function sold({ quantity = 10, paid = true } = {}) {
  const itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M", 15), unique("Return medicine"), categoryId]);
  const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, '2099-01-01', '6.00', '10.00', '12.00')", [campus, itemId, short("RB", 20)]);
  await stockInto(pharmacyStore, batchId, quantity);
  const total = (quantity * 11.2).toFixed(2);
  const sale = await pharmacyService.create(actor, {
    customerName: "Walk-in customer", customerMobile: "9876543210",
    lines: [{ batchId, quantity }],
    payments: paid ? [{ mode: "CASH", amount: total }] : [],
  });
  expect(sale.totalAmount).toBe(total);
  const line = await one("SELECT id, taxable_amount, cgst_amount, sgst_amount FROM pharmacy_sale_lines WHERE sale_id = ?", [sale.id]);
  return { saleId: sale.id, saleLineId: Number(line.id), batchId, itemId, line, total };
}

const returnOf = (saleId, lines, extra = {}) => ({ saleId, returnDate: today, reason: "Wrong medicine", lines, requestId: randomUUID(), ...extra });
const held = async (batchId, departmentId = pharmacyStore) => Number((await one("SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM department_stock WHERE batch_id = ? AND department_id = ?", [batchId, departmentId])).q);
const returnsOfSale = async (saleId) => Number((await one("SELECT COUNT(*) AS n FROM pharmacy_sale_returns WHERE sale_id = ?", [saleId])).n);
const paise = (v) => Math.round(Number(v) * 100);

describe("sale return: partial then closing", () => {
  it("(a) 4 then 6 of a line of 10: stock back in the sale's store, ledger rows, and the two notes credit the line exactly", async () => {
    const { saleId, saleLineId, batchId, line } = await sold({ quantity: 10 });
    expect(await held(batchId)).toBe(0);

    const before = await pharmacySaleReturnService.saleForReturn(actor, saleId);
    expect(before.lines[0]).toMatchObject({ saleLineId, sold: 10, returned: 0, returnable: 10 });

    // First: 4 of 10 -> taxable 40.00, CGST 2.40, SGST 2.40 = 44.80, rounded to 45.00.
    const first = await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 4 }]));
    expect(first).toMatchObject({ lineCount: 1, totalAmount: "45.00", refund: null });
    expect(first.returnNo).toMatch(/^CN/);
    expect(await held(batchId)).toBe(4);
    const firstLedger = await one("SELECT movement_type, quantity, balance_after, source_type, department_id FROM stock_ledger WHERE source_type = 'PHARMACY_SALE_RETURN' AND source_id = ? AND batch_id = ?", [first.id, batchId]);
    expect(firstLedger).toMatchObject({ movement_type: "SALE_RETURN", quantity: 4, balance_after: 4, source_type: "PHARMACY_SALE_RETURN" });
    expect(Number(firstLedger.department_id)).toBe(pharmacyStore);
    const header = await one("SELECT department_id, sale_id, taxable_total, cgst_total, sgst_total, round_off, total_amount FROM pharmacy_sale_returns WHERE id = ?", [first.id]);
    expect(header).toMatchObject({ taxable_total: "40.00", cgst_total: "2.40", sgst_total: "2.40", round_off: "0.20", total_amount: "45.00" });
    expect(Number(header.department_id)).toBe(pharmacyStore);

    const middle = await pharmacySaleReturnService.saleForReturn(actor, saleId);
    expect(middle.lines[0]).toMatchObject({ returned: 4, returnable: 6, returnedBefore: { quantity: 4, taxable: "40.00", cgst: "2.40", sgst: "2.40" } });

    // Second (closing): the last 6 -> what is left of the line, 60.00 / 3.60 / 3.60 = 67.20, rounded to 67.00.
    const second = await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 6 }]));
    expect(second.totalAmount).toBe("67.00");
    expect(await held(batchId)).toBe(10);

    const sums = await one("SELECT SUM(quantity) AS q, SUM(taxable_amount) AS taxable, SUM(cgst_amount) AS cgst, SUM(sgst_amount) AS sgst, SUM(line_total) AS total FROM pharmacy_sale_return_lines WHERE sale_line_id = ?", [saleLineId]);
    expect(Number(sums.q)).toBe(10);
    expect(paise(sums.taxable)).toBe(paise(line.taxable_amount));
    expect(paise(sums.cgst)).toBe(paise(line.cgst_amount));
    expect(paise(sums.sgst)).toBe(paise(line.sgst_amount));
    expect(paise(sums.total)).toBe(11200);
    for (const id of [first.id, second.id]) {
      const h = await one("SELECT taxable_total, cgst_total, sgst_total, round_off, total_amount FROM pharmacy_sale_returns WHERE id = ?", [id]);
      expect(paise(h.taxable_total) + paise(h.cgst_total) + paise(h.sgst_total) + paise(h.round_off)).toBe(paise(h.total_amount));
    }

    // Nothing is left to return.
    await expect(pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 1 }]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only 0 still to return/) });
    expect(await held(batchId)).toBe(10);
  });

  it("(a2) the stock goes back into the department the sale drew from (the return carries it too)", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 3 });
    const saleStore = Number((await one("SELECT department_id FROM pharmacy_sales WHERE id = ?", [saleId])).department_id);
    const r = await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 3 }]));
    expect(await held(batchId, saleStore)).toBe(3);
    expect(Number((await one("SELECT department_id FROM pharmacy_sale_returns WHERE id = ?", [r.id])).department_id)).toBe(saleStore);
    const [rows] = await db.query("SELECT DISTINCT department_id FROM stock_ledger WHERE source_type = 'PHARMACY_SALE_RETURN' AND source_id = ?", [r.id]);
    expect(rows.map((x) => Number(x.department_id))).toEqual([saleStore]);
  });

  it("(c) more than was sold is refused, a line of another sale is refused, nothing is written", async () => {
    const a = await sold({ quantity: 5 });
    const b = await sold({ quantity: 5 });
    await expect(pharmacySaleReturnService.save(actor, returnOf(a.saleId, [{ saleLineId: a.saleLineId, quantity: 6 }]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only 5 still to return \(6 entered\)/) });
    await expect(pharmacySaleReturnService.save(actor, returnOf(a.saleId, [{ saleLineId: b.saleLineId, quantity: 1 }]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not a line of this sale/) });
    expect(await returnsOfSale(a.saleId)).toBe(0);
    expect(await held(a.batchId)).toBe(0);
  });

  it("(h) a cancelled sale cannot be returned", async () => {
    const { saleId, saleLineId } = await sold({ quantity: 2, paid: false });
    await pharmacyService.cancel(actor, saleId, { reason: "Wrong medicine" });
    await expect(pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 1 }]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/cancelled sale cannot be returned/) });
    expect(await returnsOfSale(saleId)).toBe(0);
  });
});

describe("sale return: replay", () => {
  it("(b) one request key twice makes one return, one stock movement and one number", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 10 });
    const input = returnOf(saleId, [{ saleLineId, quantity: 4 }]);
    const first = await pharmacySaleReturnService.save(actor, input);
    const again = await pharmacySaleReturnService.save(actor, input);
    expect(again).toMatchObject({ id: first.id, returnNo: first.returnNo, replay: true });
    expect(await returnsOfSale(saleId)).toBe(1);
    expect(await held(batchId)).toBe(4);
  });

  it("a double submit of one request key at the same moment makes one return", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 10 });
    const input = returnOf(saleId, [{ saleLineId, quantity: 4 }]);
    const results = await Promise.allSettled([pharmacySaleReturnService.save(actor, input), pharmacySaleReturnService.save(actor, input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const ids = new Set(results.map((r) => r.value.id));
    expect(ids.size).toBe(1);
    expect(await returnsOfSale(saleId)).toBe(1);
    expect(await held(batchId)).toBe(4);
  });
});

describe("sale return: the sale after a return", () => {
  it("(d) cancel and edit are closed once a sale has a return", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 10, paid: false });
    await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 4 }]));
    await expect(pharmacyService.cancel(actor, saleId, { reason: "Wrong medicine" })).rejects.toMatchObject({ code: "SALE_HAS_RETURNS", status: 409, message: "This sale has returns. Return the rest instead." });
    await expect(pharmacyService.create(actor, { customerName: "Walk-in customer", customerMobile: "9876543210", lines: [{ batchId, quantity: 1 }], replacesSaleId: saleId })).rejects.toMatchObject({ code: "SALE_HAS_RETURNS", status: 409 });
    await expect(pharmacyService.getForEdit(actor, saleId)).rejects.toMatchObject({ code: "SALE_HAS_RETURNS" });
    expect((await one("SELECT status FROM pharmacy_sales WHERE id = ?", [saleId])).status).toBe("ACTIVE");
    expect(await held(batchId)).toBe(4); // nothing moved
  });

  it("(e) the refund due follows the exact credit, and is given back later through the refund action", async () => {
    const { saleId, saleLineId } = await sold({ quantity: 10 }); // paid 112.00
    expect((await pharmacyService.get(actor, saleId)).refundDue).toBe("0.00");
    await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 4 }])); // credit 44.80 exact (note 45.00)
    expect(await pharmacyService.get(actor, saleId)).toMatchObject({ refundDue: "44.80", returnCount: 1, returnsCredited: "44.80" });
    await expect(pharmacyService.refund(actor, saleId, { mode: "CASH", amount: "44.81" })).rejects.toThrow(/left to return/);
    expect(await pharmacyService.refund(actor, saleId, { mode: "CASH", amount: "44.80" })).toMatchObject({ refundDue: "0.00" });
    expect((await pharmacyService.get(actor, saleId)).refundDue).toBe("0.00");
    // The closing return owes the rest.
    await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 6 }]));
    expect((await pharmacyService.get(actor, saleId)).refundDue).toBe("67.20");
  });

  it("a sale not paid in full owes nothing until the credit passes the unpaid part", async () => {
    const itemSale = await sold({ quantity: 10, paid: false });
    await pharmacyService.addPayments(actor, itemSale.saleId, { payments: [{ mode: "CASH", amount: "100.00" }] });
    await pharmacySaleReturnService.save(actor, returnOf(itemSale.saleId, [{ saleLineId: itemSale.saleLineId, quantity: 1 }])); // credit 11.20 < unpaid 12.00
    expect((await pharmacyService.get(actor, itemSale.saleId)).refundDue).toBe("0.00");
    await pharmacySaleReturnService.save(actor, returnOf(itemSale.saleId, [{ saleLineId: itemSale.saleLineId, quantity: 2 }])); // credit 33.60 > unpaid 12.00 -> 21.60
    expect((await pharmacyService.get(actor, itemSale.saleId)).refundDue).toBe("21.60");
  });
});

describe("sale return: balance and payment status", () => {
  it("a part-paid sale whose return credit covers the unpaid part owes nothing: balance 0, PAID, no more payment taken", async () => {
    // Sale of 10 at 11.20 = 112.00, paid 44.80. Returning 4 (credit 44.80) leaves it worth 67.20; returning the other 6 leaves it worth nothing.
    const s = await sold({ quantity: 10, paid: false });
    await pharmacyService.addPayments(actor, s.saleId, { payments: [{ mode: "CASH", amount: "44.80" }] });
    expect(await pharmacyService.get(actor, s.saleId)).toMatchObject({ balance: "67.20", refundDue: "0.00" });
    await pharmacySaleReturnService.save(actor, returnOf(s.saleId, [{ saleLineId: s.saleLineId, quantity: 4 }])); // credit 44.80 -> worth 67.20
    const after = await pharmacyService.get(actor, s.saleId);
    expect(after).toMatchObject({ balance: "22.40", refundDue: "0.00" });
    await pharmacySaleReturnService.save(actor, returnOf(s.saleId, [{ saleLineId: s.saleLineId, quantity: 6 }])); // credit 112.00 -> worth 0
    const closed = await pharmacyService.get(actor, s.saleId);
    expect(closed).toMatchObject({ balance: "0.00", refundDue: "44.80" });
    await expect(pharmacyService.addPayments(actor, s.saleId, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toThrow(/already paid/);
    const today = await pharmacyService.listToday(actor);
    expect(today.find((r) => r.id === s.saleId)).toMatchObject({ balance: "0.00" });
  });

  it("paid 60 of a 112.00 sale, 6 returned (credit 67.20 > unpaid 52.00): PAID, balance 0, an extra 1.00 refused", async () => {
    const s = await sold({ quantity: 10, paid: false });
    await pharmacyService.addPayments(actor, s.saleId, { payments: [{ mode: "CASH", amount: "60.00" }] });
    await pharmacySaleReturnService.save(actor, returnOf(s.saleId, [{ saleLineId: s.saleLineId, quantity: 6 }])); // worth 44.80; paid 60 -> 15.20 back
    expect(await pharmacyService.get(actor, s.saleId)).toMatchObject({ balance: "0.00", refundDue: "15.20" });
    await expect(pharmacyService.addPayments(actor, s.saleId, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toThrow(/already paid/);
    const listed = (await pharmacyService.listToday(actor)).find((r) => r.id === s.saleId);
    expect(listed).toMatchObject({ paymentStatus: "PAID", balance: "0.00" });
  });
});

describe("sale return: refund now", () => {
  it("(f) gives the credit back at once, linked to the return, capped by what the sale owes", async () => {
    const { saleId, saleLineId } = await sold({ quantity: 10 });
    const r = await pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 4 }], { refundNow: { mode: "CASH" } }));
    expect(r.refund).toMatchObject({ amount: "44.80", mode: "CASH" }); // the exact credit, not the note's rounded 45.00
    const row = await one("SELECT id, sale_id, return_id, amount, mode FROM pharmacy_refunds WHERE return_id = ?", [r.id]);
    expect(row).toMatchObject({ amount: "44.80", mode: "CASH" });
    expect(Number(row.sale_id)).toBe(saleId);
    expect((await pharmacyService.get(actor, saleId)).refundDue).toBe("0.00");
    const audit = await one("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'PHARMACY_REFUND_GIVEN' AND entity_type = 'pharmacy_refunds' AND entity_id = ?", [row.id]);
    expect(Number(audit.n)).toBe(1);

    // A sale paid only 20.00 of 112.00: a return that does not pass the unpaid part owes nothing, so no refund row is made.
    const part = await sold({ quantity: 10, paid: false });
    await pharmacyService.addPayments(actor, part.saleId, { payments: [{ mode: "CASH", amount: "20.00" }] });
    const none = await pharmacySaleReturnService.save(actor, returnOf(part.saleId, [{ saleLineId: part.saleLineId, quantity: 4 }], { refundNow: { mode: "CASH" } }));
    expect(none.refund).toBeNull();
    expect(Number((await one("SELECT COUNT(*) AS n FROM pharmacy_refunds WHERE return_id = ?", [none.id])).n)).toBe(0);
  });
});

describe("sale return: two at the same moment", () => {
  it("(g) two returns of 6 of a line of 10: exactly one succeeds, stock ends at 6", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 10 });
    const results = await Promise.allSettled([
      pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 6 }])),
      pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 6 }])),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason.message).toMatch(/only 4 still to return/);
    expect(await returnsOfSale(saleId)).toBe(1);
    expect(await held(batchId)).toBe(6);
    const total = await one("SELECT COALESCE(SUM(quantity), 0) AS q FROM pharmacy_sale_return_lines WHERE sale_line_id = ?", [saleLineId]);
    expect(Number(total.q)).toBe(6);
  });

  it("a return and a cancel of one sale at the same moment: one wins, never both", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 10, paid: false });
    const results = await Promise.allSettled([pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 4 }])), pharmacyService.cancel(actor, saleId, { reason: "Wrong medicine" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const status = (await one("SELECT status FROM pharmacy_sales WHERE id = ?", [saleId])).status;
    const returns = await returnsOfSale(saleId);
    expect(status === "CANCELLED" ? returns : returns - 1).toBe(0); // cancelled -> no return; standing -> exactly one
    expect(await held(batchId)).toBe(status === "CANCELLED" ? 10 : 4);
  });

  it("an edit and a return of one sale at the same moment: exactly one wins, the stock is never restored twice", async () => {
    const { saleId, saleLineId, batchId } = await sold({ quantity: 10, paid: false });
    const results = await Promise.allSettled([
      pharmacySaleReturnService.save(actor, returnOf(saleId, [{ saleLineId, quantity: 4 }])),
      pharmacyService.create(actor, { customerName: "Walk-in customer", customerMobile: "9876543210", lines: [{ batchId, quantity: 1 }], replacesSaleId: saleId }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const status = (await one("SELECT status FROM pharmacy_sales WHERE id = ?", [saleId])).status;
    const returns = await returnsOfSale(saleId);
    if (status === "CANCELLED") {
      // The edit won: old 10 back, new sale of 1 taken; the return was refused.
      expect(returns).toBe(0);
      expect(await held(batchId)).toBe(9);
    } else {
      // The return won: 4 back, the edit refused with SALE_HAS_RETURNS; nothing else moved.
      expect(returns).toBe(1);
      expect(results.find((r) => r.status === "rejected").reason).toMatchObject({ code: "SALE_HAS_RETURNS" });
      expect(await held(batchId)).toBe(4);
    }
  });
});

describe("sale return: a pre-GST sale with a whole-sale discount", () => {
  it("is refused with SALE_NOT_RETURNABLE (its lines were backfilled before the discount), flagged in the picker, and nothing moves", async () => {
    // A sale of 10 at 10.00 with a 10.00 whole-sale discount and no GST, then its lines put back the way the 0145 backfill left a pre-GST sale:
    // taxable = net (before the whole-sale discount), no tax. Lines sum to 100.00, the sale total is 90.00.
    const itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M", 15), unique("Old sale medicine"), categoryId]);
    const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, '2099-01-01', '6.00', '10.00', '0.00')", [campus, itemId, short("RB", 20)]);
    await stockInto(pharmacyStore, batchId, 10);
    const sale = await pharmacyService.create(actor, { customerName: "Walk-in customer", customerMobile: "9876543210", lines: [{ batchId, quantity: 10 }], discount: { type: "AMOUNT", value: "10" }, discountReason: "Offer" });
    expect(sale.totalAmount).toBe("90.00");
    await db.execute("UPDATE pharmacy_sale_lines SET taxable_amount = net_amount, cgst_amount = 0, sgst_amount = 0 WHERE sale_id = ?", [sale.id]);
    const line = await one("SELECT id FROM pharmacy_sale_lines WHERE sale_id = ?", [sale.id]);

    await expect(pharmacySaleReturnService.saleForReturn(actor, sale.id)).rejects.toMatchObject({ code: "SALE_NOT_RETURNABLE", status: 409 });
    await expect(pharmacySaleReturnService.save(actor, returnOf(sale.id, [{ saleLineId: Number(line.id), quantity: 2 }]))).rejects.toMatchObject({ code: "SALE_NOT_RETURNABLE", status: 409, message: expect.stringMatching(/before GST with a whole-sale discount/) });
    expect(await returnsOfSale(sale.id)).toBe(0);
    expect(await held(batchId)).toBe(0);
    const picked = (await pharmacySaleReturnService.formOptions(actor, { q: sale.saleNo })).sales.find((x) => x.id === sale.id);
    expect(picked.notReturnableReason).toMatch(/cannot be returned here/);
  });

  it("a return list range of more than 366 days is refused", async () => {
    await expect(pharmacySaleReturnService.listRecent(actor, { from: "2025-01-01", to: today })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/at most 366 days/) });
  });
});
