// Goods receipts through the real service, repositories and schema (plan-purchase-slice2-purchase, Task 4, Step 2): (a) a PO of 10 received as
// 6 (+2 free) then 4 goes PARTLY_RECEIVED then CLOSED, the PO's store holds 10 + free and the ledger sums to the quantity held; (b) Review Focus 1:
// two receipts of 6 at the same moment against a PO line of 10 — exactly one succeeds; (c) a receipt made before migration 0150 still lists as
// DIRECT with its total.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { ipActor, mainDepartmentId } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

// A short unique code for the narrow columns (item code 15, supplier / category code 10, receipt no 20, batch no 40): process id + time + a
// counter, so cutting it never drops the part that makes it unique.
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
  actor = await ipActor("ADMIN");
  store = await mainDepartmentId(campus);
  // The clinic and the supplier are in the same state: CGST + SGST.
  await db.execute("UPDATE campuses SET state_code = '32' WHERE id = ?", [campus]);
  supplierId = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [campus, short("S"), unique("GRN supplier")]);
  categoryId = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("GRN category")]);
});

// A fresh item per test, so its stock and ledger sums belong to that test alone.
const newItem = () => insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M", 15), unique("GRN item"), categoryId]);

// An issued PO for `quantity` of the item into the Main store. Returns { poId, poLineId }.
async function issuedPo(itemId, quantity = 10) {
  const created = await purchaseOrderService.save(actor, {
    intent: "ISSUE",
    poType: "REGULAR",
    supplierId,
    departmentId: store,
    poDate: today,
    expectedDate: null,
    notes: null,
    lines: [{ itemId, quantity, unitCost: "10", discountPercent: "0", gstRate: "12" }],
    requestId: randomUUID(),
  });
  const line = await one("SELECT id FROM purchase_order_lines WHERE po_id = ?", [created.id]);
  return { poId: created.id, poLineId: Number(line.id) };
}

const grn = ({ poId, poLineId, itemId, quantity, freeQuantity = 0, batchNo = short("B", 20) }) => ({
  receiptType: "PO",
  poId,
  supplierId,
  supplierInvoiceNo: unique("INV").slice(0, 40),
  invoiceDate: today,
  departmentId: null,
  notes: null,
  lines: [{ poLineId, itemId, batchNo, expiryDate: expiry, quantity, freeQuantity, unitCost: "10", discountPercent: "0", gstRate: "12", mrp: "15" }],
  requestId: randomUUID(),
});

const heldInStore = async (itemId) =>
  Number((await one("SELECT COALESCE(SUM(ds.qty_on_hand), 0) AS q FROM department_stock ds JOIN stock_batches b ON b.id = ds.batch_id WHERE b.item_id = ? AND ds.department_id = ?", [itemId, store])).q);
const ledgerSum = async (itemId) => Number((await one("SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_ledger WHERE item_id = ? AND department_id = ?", [itemId, store])).q);
const receivedOf = async (poLineId) => Number((await one("SELECT received_quantity AS q FROM purchase_order_lines WHERE id = ?", [poLineId])).q);
const statusOf = async (poId) => (await one("SELECT status, closed_at, close_reason FROM purchase_orders WHERE id = ?", [poId]));

describe("goods receipt against a purchase order", () => {
  it("(a) receives 6 (+2 free) then 4 of 10: PARTLY_RECEIVED then CLOSED, the PO's store holds 12, the ledger matches", async () => {
    const itemId = await newItem();
    const { poId, poLineId } = await issuedPo(itemId, 10);

    const first = await goodsReceiptService.receive(actor, grn({ poId, poLineId, itemId, quantity: 6, freeQuantity: 2 }));
    expect(first).toMatchObject({ lineCount: 1, poStatus: "PARTLY_RECEIVED" });
    expect(await receivedOf(poLineId)).toBe(6); // free quantity is not counted against the order
    expect((await statusOf(poId)).status).toBe("PARTLY_RECEIVED");

    const second = await goodsReceiptService.receive(actor, grn({ poId, poLineId, itemId, quantity: 4 }));
    expect(second.poStatus).toBe("CLOSED");
    expect(await receivedOf(poLineId)).toBe(10);
    const po = await statusOf(poId);
    expect(po.status).toBe("CLOSED");
    expect(po.closed_at).not.toBeNull();
    expect(po.close_reason).toBeTruthy();

    expect(await heldInStore(itemId)).toBe(12);
    expect(await ledgerSum(itemId)).toBe(12);

    // The header reconciles (the table's check also holds it) and points at the PO and its store.
    const header = await one("SELECT receipt_type, po_id, department_id, supply_type, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount FROM purchase_receipts WHERE id = ?", [first.id]);
    expect(header).toMatchObject({ receipt_type: "PO", supply_type: "INTRA", taxable_total: "60.00", cgst_total: "3.60", sgst_total: "3.60", igst_total: "0.00", round_off: "-0.20", total_amount: "67.00" });
    expect(Number(header.po_id)).toBe(poId);
    expect(Number(header.department_id)).toBe(store);
    const line = await one("SELECT quantity, free_quantity, po_line_id, line_total FROM purchase_receipt_lines WHERE receipt_id = ?", [first.id]);
    expect(line).toMatchObject({ quantity: 6, free_quantity: 2, line_total: "67.20" });

    // A closed PO cannot be received again.
    await expect(goodsReceiptService.receive(actor, grn({ poId, poLineId, itemId, quantity: 1 }))).rejects.toMatchObject({ status: 409 });

    const audit = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'purchase_receipts' AND entity_id = ? AND event_type = 'STOCK_RECEIVED'", [first.id]);
    expect(Number(audit.n)).toBe(1);
  });

  it("(b) two receipts of 6 at the same moment against a line of 10: exactly one succeeds, received 6, stock 6", async () => {
    const itemId = await newItem();
    const { poId, poLineId } = await issuedPo(itemId, 10);

    const results = await Promise.allSettled([
      goodsReceiptService.receive(actor, grn({ poId, poLineId, itemId, quantity: 6 })),
      goodsReceiptService.receive(actor, grn({ poId, poLineId, itemId, quantity: 6 })),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toMatchObject({ message: expect.stringMatching(/only 4 TAB still to receive/) });

    expect(await receivedOf(poLineId)).toBe(6);
    expect(await heldInStore(itemId)).toBe(6);
    expect(await ledgerSum(itemId)).toBe(6);
    const receipts = await one("SELECT COUNT(*) AS n FROM purchase_receipts WHERE po_id = ?", [poId]);
    expect(Number(receipts.n)).toBe(1);
  });

  it("makes one receipt for two submits with the same requestId", async () => {
    const itemId = await newItem();
    const { poId, poLineId } = await issuedPo(itemId, 10);
    const data = grn({ poId, poLineId, itemId, quantity: 3 });
    const [a, b] = await Promise.all([goodsReceiptService.receive(actor, data), goodsReceiptService.receive(actor, data)]);
    expect(a.id).toBe(b.id);
    expect(await receivedOf(poLineId)).toBe(3);
    expect(await heldInStore(itemId)).toBe(3);
  });

  it("fix round 1: two submits of the FULL quantity (10 of 10) with the same requestId return the same receipt; received 10, stock 10", async () => {
    const itemId = await newItem();
    const { poId, poLineId } = await issuedPo(itemId, 10);
    const data = grn({ poId, poLineId, itemId, quantity: 10 });
    const [a, b] = await Promise.all([goodsReceiptService.receive(actor, data), goodsReceiptService.receive(actor, data)]);
    expect(a.id).toBe(b.id);
    expect(a.receiptNo).toBe(b.receiptNo);
    expect(await receivedOf(poLineId)).toBe(10);
    expect(await heldInStore(itemId)).toBe(10);
    expect(await ledgerSum(itemId)).toBe(10);
    expect((await statusOf(poId)).status).toBe("CLOSED");
    const receipts = await one("SELECT COUNT(*) AS n FROM purchase_receipts WHERE po_id = ?", [poId]);
    expect(Number(receipts.n)).toBe(1);
  });

  it("refuses the same supplier invoice twice with a 409", async () => {
    const itemId = await newItem();
    const { poId, poLineId } = await issuedPo(itemId, 10);
    const data = grn({ poId, poLineId, itemId, quantity: 2 });
    await goodsReceiptService.receive(actor, data);
    await expect(goodsReceiptService.receive(actor, { ...data, requestId: randomUUID(), lines: [{ ...data.lines[0], batchNo: short("B", 20) }] })).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/^This supplier invoice has already been received/),
    });
    expect(await receivedOf(poLineId)).toBe(2);
  });
});

describe("receipts made before migration 0150", () => {
  it("(c) a receipt written with only the old columns lists as DIRECT with its total", async () => {
    const itemId = await newItem();
    const receiptNo = short("OLD", 20);
    // The pre-0150 columns only (department_id and taxable_total as 0150's backfill sets them); receipt_type and supply_type take their defaults.
    const receiptId = await insert(
      `INSERT INTO purchase_receipts (campus_id, receipt_no, supplier_id, department_id, supplier_invoice_no, invoice_date, receipt_date, total_amount, taxable_total, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, '250.00', '250.00', NULL, ?)`,
      [campus, receiptNo, supplierId, store, unique("OINV").slice(0, 40), today, today, actor.id],
    );
    const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp) VALUES (?, ?, ?, ?, '2.50', '4.00')", [campus, itemId, short("OB", 40), expiry]);
    await db.execute(
      `INSERT INTO purchase_receipt_lines (receipt_id, line_no, item_id, batch_id, quantity, unit_cost, mrp, expiry_date, line_amount, taxable_amount, line_total)
       VALUES (?, 1, ?, ?, 100, '2.50', '4.00', ?, '250.00', '250.00', '250.00')`,
      [receiptId, itemId, batchId, expiry],
    );

    const page = await goodsReceiptService.listRecent(actor, { q: receiptNo });
    const row = page.rows.find((r) => r.id === receiptId);
    expect(row).toMatchObject({ receiptNo, receiptType: "DIRECT", poId: null, supplyType: "INTRA", totalAmount: "250.00", taxableTotal: "250.00", lineCount: 1 });

    const view = await goodsReceiptService.get(actor, receiptId);
    expect(view.lines[0]).toMatchObject({ quantity: 100, freeQuantity: 0, lineTotal: "250.00" });
  });
});
