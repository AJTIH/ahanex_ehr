// Purchase orders through the real service, repository and schema (plan-purchase-slice2-purchase, Task 3, Step 2): a draft is created, edited,
// issued and cancelled; a repeated request key makes one order; another campus cannot read the order.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { ipActor, mainDepartmentId } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

let actor;
let store;
let supplierId;
let itemId;

beforeAll(async () => {
  const campus = await campusId();
  actor = await ipActor("ADMIN");
  store = await mainDepartmentId(campus);
  // The clinic and the supplier are in the same state, so the order splits the tax into CGST and SGST.
  await db.execute("UPDATE campuses SET state_code = '32' WHERE id = ?", [campus]);
  supplierId = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [campus, unique("S").slice(0, 10), unique("IT supplier")]);
  const category = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, unique("K").slice(0, 10), unique("IT category")]);
  itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, unique("M").slice(0, 15), unique("IT item"), category]);
});

const form = (extra = {}) => ({
  intent: "DRAFT",
  poType: "REGULAR",
  supplierId,
  departmentId: store,
  poDate: "2026-12-13",
  expectedDate: null,
  notes: null,
  lines: [{ itemId, quantity: 10, unitCost: "10", discountPercent: "0", gstRate: "12" }],
  requestId: randomUUID(),
  ...extra,
});

describe("purchase orders", () => {
  it("creates a draft, edits it, issues it and cancels it", async () => {
    const created = await purchaseOrderService.save(actor, form());
    expect(created).toMatchObject({ status: "DRAFT", totalAmount: "112.00", lineCount: 1 });
    expect(created.poNo).toBeTruthy();

    const edited = await purchaseOrderService.update(actor, created.id, form({ poId: created.id, lines: [{ itemId, quantity: 20, unitCost: "10", discountPercent: "0", gstRate: "12" }] }));
    expect(edited).toMatchObject({ id: created.id, status: "DRAFT", totalAmount: "224.00", lineCount: 1 });
    const view = await purchaseOrderService.get(actor, created.id);
    expect(view.lines).toHaveLength(1);
    expect(view.lines[0]).toMatchObject({ orderedQuantity: 20, taxableAmount: "200.00", cgstAmount: "12.00", sgstAmount: "12.00", lineTotal: "224.00" });

    const issued = await purchaseOrderService.issue(actor, created.id);
    expect(issued.status).toBe("ISSUED");
    const row = await one("SELECT status, issued_by, issued_at FROM purchase_orders WHERE id = ?", [created.id]);
    expect(row.status).toBe("ISSUED");
    expect(Number(row.issued_by)).toBe(actor.id);
    expect(row.issued_at).not.toBeNull();

    // An issued order can no longer be edited.
    await expect(purchaseOrderService.update(actor, created.id, form({ poId: created.id }))).rejects.toMatchObject({ status: 409 });

    const cancelled = await purchaseOrderService.cancel(actor, created.id, { reason: "Ordered by mistake" });
    expect(cancelled.status).toBe("CANCELLED");
    const after = await one("SELECT status, cancel_reason, cancelled_by FROM purchase_orders WHERE id = ?", [created.id]);
    expect(after).toMatchObject({ status: "CANCELLED", cancel_reason: "Ordered by mistake" });

    const events = await db.query("SELECT event_type FROM audit_events WHERE entity_type = 'purchase_orders' AND entity_id = ? ORDER BY id", [created.id]);
    expect(events[0].map((e) => e.event_type)).toEqual(["PURCHASE_ORDER_CREATED", "PURCHASE_ORDER_UPDATED", "PURCHASE_ORDER_ISSUED", "PURCHASE_ORDER_CANCELLED"]);
  });

  it("makes one order for two saves with the same requestId", async () => {
    const data = form();
    const [a, b] = await Promise.all([purchaseOrderService.save(actor, data), purchaseOrderService.save(actor, data)]);
    expect(a.id).toBe(b.id);
    const count = await one("SELECT COUNT(*) AS n FROM purchase_orders WHERE request_id = ?", [data.requestId]);
    expect(Number(count.n)).toBe(1);
  });

  it("does not let a user of another campus read the order", async () => {
    const created = await purchaseOrderService.save(actor, form());
    const otherCampus = await insert("INSERT INTO campuses (code, name) VALUES (?, 'Other campus')", [unique("CB").slice(0, 30)]);
    const other = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: otherCampus }), otherCampus);
    await expect(purchaseOrderService.get(other, created.id)).rejects.toMatchObject({ code: "PURCHASE_ORDER_NOT_FOUND", status: 404 });
  });
});
