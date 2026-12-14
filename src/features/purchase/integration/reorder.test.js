// The reorder list through the real services, repositories and schema (plan-purchase-slice2-purchase, Task 5, Step 2): stock 5 / level 20 /
// open order 10 suggests a shortfall of 5; after the drafts are made the same list no longer suggests the item (the new draft counts as open);
// a batch held in another store does not change this store's on-hand; a repeated or racing submit of one form makes one set of orders.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { reorderService } from "@/features/purchase/services/reorderService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createDepartment, ipActor, mainDepartmentId, stockInto } from "../../../../test-support/ip-fixtures.js";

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
let store;
let supplierId;
let categoryId;

beforeAll(async () => {
  campus = await campusId();
  actor = await ipActor("ADMIN");
  store = await mainDepartmentId(campus);
  await db.execute("UPDATE campuses SET state_code = '32' WHERE id = ?", [campus]);
  supplierId = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [campus, short("S"), unique("ROL supplier")]);
  categoryId = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("ROL category")]);
});

// An item with reorder level 20, a preferred supplier and a GST rate, that has been bought once (so it has a last cost) and then used up to
// `held` units in the Main store: the direct receipt of `held` units makes the batch and the cost.
async function newItem({ held = 5, level = 20, active = true } = {}) {
  const itemId = await insert(
    "INSERT INTO items (campus_id, code, name, category_id, unit, reorder_level, default_gst_rate, preferred_supplier_id) VALUES (?, ?, ?, ?, 'TAB', ?, '12.00', ?)",
    [campus, short("M", 15), unique("ROL item"), categoryId, level, supplierId],
  );
  if (held > 0) {
    await goodsReceiptService.receive(actor, {
      receiptType: "DIRECT",
      poId: null,
      supplierId,
      supplierInvoiceNo: unique("INV").slice(0, 40),
      invoiceDate: today,
      departmentId: store,
      notes: null,
      lines: [{ poLineId: null, itemId, batchNo: short("B", 20), expiryDate: addDays(today, 400), quantity: held, freeQuantity: 0, unitCost: "10", discountPercent: "0", gstRate: "12", mrp: "15" }],
      requestId: randomUUID(),
    });
  }
  if (!active) await db.execute("UPDATE items SET is_active = 0 WHERE id = ?", [itemId]);
  return itemId;
}

const suggestionFor = async (itemId) => (await reorderService.suggestions(actor, { departmentId: store })).rows.find((r) => r.itemId === itemId);
const form = (itemId, quantity, extra = {}) => ({ departmentId: store, groups: [{ supplierId, lines: [{ itemId, quantity }] }], requestId: randomUUID(), ...extra });

describe("reorder list", () => {
  it("stock 5, level 20, open order 10 -> shortfall 5; after the drafts are made the item is no longer suggested", async () => {
    const itemId = await newItem({ held: 5 });
    expect(await suggestionFor(itemId)).toMatchObject({ onHand: 5, openOrdered: 0, shortfall: 15, preferredSupplier: { id: supplierId }, lastCost: "10.00", defaultGstRate: "12.00" });

    await purchaseOrderService.save(actor, {
      intent: "DRAFT",
      poType: "REGULAR",
      supplierId,
      departmentId: store,
      poDate: today,
      expectedDate: null,
      notes: null,
      lines: [{ itemId, quantity: 10, unitCost: "10", discountPercent: "0", gstRate: "12" }],
      requestId: randomUUID(),
    });
    const partly = await suggestionFor(itemId);
    expect(partly).toMatchObject({ onHand: 5, openOrdered: 10, shortfall: 5, suggestedQuantity: 5 });

    const made = await reorderService.createDrafts(actor, form(itemId, partly.suggestedQuantity));
    expect(made.orders).toHaveLength(1);
    expect(made.orders[0]).toMatchObject({ lineCount: 1 });
    const po = await one("SELECT po_type, status, department_id, supplier_id FROM purchase_orders WHERE id = ?", [made.orders[0].id]);
    expect(po).toMatchObject({ po_type: "REORDER", status: "DRAFT" });
    expect(Number(po.department_id)).toBe(store);
    const line = await one("SELECT ordered_quantity, unit_cost, gst_rate FROM purchase_order_lines WHERE po_id = ?", [made.orders[0].id]);
    expect(line).toMatchObject({ ordered_quantity: 5, unit_cost: "10.00", gst_rate: "12.00" });

    // The new draft counts as open: 5 held + 10 + 5 ordered covers the level.
    expect(await suggestionFor(itemId)).toBeUndefined();
  });

  it("a batch of the item held in another store does not change this store's on-hand", async () => {
    const itemId = await newItem({ held: 5 });
    const other = await createDepartment();
    const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp) VALUES (?, ?, ?, '2099-01-01', '10.00', '15.00')", [campus, itemId, short("X", 20)]);
    await stockInto(other, batchId, 40);
    expect(await suggestionFor(itemId)).toMatchObject({ onHand: 5 });
  });

  it("an inactive item and an item above its level are not suggested", async () => {
    const inactive = await newItem({ held: 5, active: false });
    const covered = await newItem({ held: 25 });
    const noLevel = await newItem({ held: 5, level: 0 });
    for (const itemId of [inactive, covered, noLevel]) expect(await suggestionFor(itemId)).toBeUndefined();
  });

  it("two drafts for two suppliers are made in one go, one order per supplier", async () => {
    const a = await newItem({ held: 5 });
    const b = await newItem({ held: 5 });
    const second = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [campus, short("S"), unique("ROL supplier B")]);
    const made = await reorderService.createDrafts(actor, {
      departmentId: store,
      groups: [
        { supplierId, lines: [{ itemId: a, quantity: 15 }] },
        { supplierId: second, lines: [{ itemId: b, quantity: 15 }] },
      ],
      requestId: randomUUID(),
    });
    expect(made.orders).toHaveLength(2);
    expect(new Set(made.orders.map((o) => o.id)).size).toBe(2);
  });

  it("a group without a supplier is refused and nothing is written", async () => {
    const itemId = await newItem({ held: 5 });
    const before = Number((await one("SELECT COUNT(*) AS n FROM purchase_orders WHERE campus_id = ? AND po_type = 'REORDER'", [campus])).n);
    await expect(reorderService.createDrafts(actor, { departmentId: store, groups: [{ supplierId: null, lines: [{ itemId, quantity: 15 }] }], requestId: randomUUID() })).rejects.toMatchObject({ status: 400 });
    const after = Number((await one("SELECT COUNT(*) AS n FROM purchase_orders WHERE campus_id = ? AND po_type = 'REORDER'", [campus])).n);
    expect(after).toBe(before);
  });

  it("the same form submitted twice, one after the other or at the same moment, makes one order", async () => {
    const itemId = await newItem({ held: 5 });
    const data = form(itemId, 15);
    const first = await reorderService.createDrafts(actor, data);
    const again = await reorderService.createDrafts(actor, data);
    expect(again.orders.map((o) => o.id)).toEqual(first.orders.map((o) => o.id));

    const racing = form(await newItem({ held: 5 }), 15);
    const [x, y] = await Promise.all([reorderService.createDrafts(actor, racing), reorderService.createDrafts(actor, racing)]);
    expect(x.orders.map((o) => o.id)).toEqual(y.orders.map((o) => o.id));
  });
});
