// Stock transfers through the real service, repositories, stock service and schema (plan-purchase-slice3-return-transfer, Task 5, Step 3):
// (a) A -> B: both stores' quantities, both ledger rows (TRANSFER_OUT negative with its balance, TRANSFER_IN positive), the batch's total
// across the stores unchanged; (b) A -> B and B -> A of the same batch at the same moment: no deadlock error ever surfaces (both succeed, or
// one is cleanly refused with a 400 for lack of stock), stock never negative (Review Focus 4); (c) a transfer larger than the source holds is
// refused and writes nothing; (d) an expired batch is refused; (e) a department that is not a store is refused and no stock row is made for
// it; (f) a replay writes nothing and two submits of one request key at the same moment make one transfer; (g) another campus cannot move
// or read this campus's stock. Not run by the agent: `npm run test:integration -- stock-transfer` (needs migration 0151 in chams_test).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { stockTransferService } from "@/features/purchase/services/stockTransferService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createDepartment, createStockedItem, ipActor, mainDepartmentId, stockInto } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const today = todayInClinic();

let campus;
let actor;
let storeA; // the Main store
let storeB; // a second store made here

async function newStore() {
  const org = await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [campus]);
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name, is_store) VALUES (?, ?, ?, 1)", [org.id, unique("TS").slice(0, 28), unique("Transfer store")]);
  return Number(result.insertId);
}

beforeAll(async () => {
  campus = await campusId();
  // ADMIN holds PUR.TRANSFER.* (0151).
  actor = await ipActor("ADMIN");
  storeA = await mainDepartmentId(campus);
  storeB = await newStore();
});

// A fresh batch holding `quantity` in store A (the Main store).
const stocked = async (quantity = 20) => (await createStockedItem({ quantity })).batchId;

const transferOf = (batchId, quantity, extra = {}) => ({
  fromDepartmentId: storeA,
  toDepartmentId: storeB,
  transferDate: today,
  reason: "Ward restock",
  lines: [{ batchId, quantity }],
  requestId: randomUUID(),
  ...extra,
});

const held = async (batchId, departmentId) => Number((await one("SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM department_stock WHERE batch_id = ? AND department_id = ?", [batchId, departmentId])).q);
const ledgerSum = async (batchId, departmentId) => Number((await one("SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_ledger WHERE batch_id = ? AND department_id = ?", [batchId, departmentId])).q);
const total = async (batchId) => Number((await one("SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM department_stock WHERE batch_id = ?", [batchId])).q);
const transfersWithKey = async (requestId) => Number((await one("SELECT COUNT(*) AS n FROM stock_transfers WHERE request_id = ?", [requestId])).n);
const negativeRows = async (batchId) => Number((await one("SELECT COUNT(*) AS n FROM stock_ledger WHERE batch_id = ? AND balance_after < 0", [batchId])).n);

describe("stock transfer: the posting", () => {
  it("(a) A -> B: quantities, both ledger rows, header and line; the batch's total across the stores is unchanged", async () => {
    const batchId = await stocked(20);
    const result = await stockTransferService.save(actor, transferOf(batchId, 6));
    expect(result).toMatchObject({ lineCount: 1 });
    expect(result.transferNo).toBeTruthy();

    expect(await held(batchId, storeA)).toBe(14);
    expect(await held(batchId, storeB)).toBe(6);
    expect(await total(batchId)).toBe(20);
    expect(await ledgerSum(batchId, storeA)).toBe(14);
    expect(await ledgerSum(batchId, storeB)).toBe(6);

    const out = await one("SELECT movement_type, quantity, balance_after, source_type FROM stock_ledger WHERE source_type = 'STOCK_TRANSFER' AND source_id = ? AND batch_id = ? AND department_id = ?", [result.id, batchId, storeA]);
    expect(out).toMatchObject({ movement_type: "TRANSFER_OUT", quantity: -6, balance_after: 14, source_type: "STOCK_TRANSFER" });
    const inn = await one("SELECT movement_type, quantity, balance_after FROM stock_ledger WHERE source_type = 'STOCK_TRANSFER' AND source_id = ? AND batch_id = ? AND department_id = ?", [result.id, batchId, storeB]);
    expect(inn).toMatchObject({ movement_type: "TRANSFER_IN", quantity: 6, balance_after: 6 });

    const header = await one("SELECT from_department_id, to_department_id, transfer_date, reason FROM stock_transfers WHERE id = ?", [result.id]);
    expect(Number(header.from_department_id)).toBe(storeA);
    expect(Number(header.to_department_id)).toBe(storeB);
    expect(header.reason).toBe("Ward restock");
    const line = await one("SELECT batch_id, quantity, line_no FROM stock_transfer_lines WHERE transfer_id = ?", [result.id]);
    expect(Number(line.batch_id)).toBe(batchId);
    expect(line).toMatchObject({ quantity: 6, line_no: 1 });

    const audit = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'stock_transfers' AND entity_id = ? AND event_type = 'STOCK_TRANSFERRED'", [result.id]);
    expect(Number(audit.n)).toBe(1);

    // And the view reads it back.
    const view = await stockTransferService.get(actor, result.id);
    expect(view.transfer).toMatchObject({ id: result.id, fromDepartmentId: storeA, toDepartmentId: storeB, lineCount: 1 });
    expect(view.lines).toHaveLength(1);
  });

  it("(a2) the whole quantity can move, and then one more is refused", async () => {
    const batchId = await stocked(5);
    await stockTransferService.save(actor, transferOf(batchId, 5));
    expect(await held(batchId, storeA)).toBe(0);
    expect(await held(batchId, storeB)).toBe(5);
    await expect(stockTransferService.save(actor, transferOf(batchId, 1))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only 0 TAB in/) });
    expect(await total(batchId)).toBe(5);
    expect(await negativeRows(batchId)).toBe(0);
  });

  it("(a3) two lines in one transfer, in opposite batch order to the form, both move", async () => {
    const first = await stocked(10);
    const second = await stocked(10);
    const result = await stockTransferService.save(actor, transferOf(first, 3, { lines: [{ batchId: second, quantity: 4 }, { batchId: first, quantity: 3 }] }));
    expect(result.lineCount).toBe(2);
    expect(await held(first, storeB)).toBe(3);
    expect(await held(second, storeB)).toBe(4);
    expect(await total(first)).toBe(10);
    expect(await total(second)).toBe(10);
  });
});

describe("stock transfer: A -> B and B -> A at the same moment", () => {
  it("(b) no deadlock error surfaces: both succeed or one is cleanly refused (a 400); stock is never negative and the total is unchanged", async () => {
    for (let round = 0; round < 3; round += 1) {
      const batchId = await stocked(20);
      await stockInto(storeB, batchId, 10);
      const results = await Promise.allSettled([
        stockTransferService.save(actor, transferOf(batchId, 5)),
        stockTransferService.save(actor, transferOf(batchId, 5, { fromDepartmentId: storeB, toDepartmentId: storeA })),
      ]);
      for (const r of results) {
        if (r.status === "rejected") expect(r.reason).toMatchObject({ status: 400 }); // a refusal for lack of stock, never a 500 / deadlock
      }
      const done = results.filter((r) => r.status === "fulfilled").length;
      expect(done).toBeGreaterThanOrEqual(1);
      // 20 + 10 stay 30 in total; each store's quantity equals its ledger; nothing went below zero.
      expect(await total(batchId)).toBe(30);
      expect(await held(batchId, storeA)).toBe(await ledgerSum(batchId, storeA));
      expect(await held(batchId, storeB)).toBe(await ledgerSum(batchId, storeB));
      expect(await negativeRows(batchId)).toBe(0);
      if (done === 2) {
        // Equal and opposite: back where they started.
        expect(await held(batchId, storeA)).toBe(20);
        expect(await held(batchId, storeB)).toBe(10);
      }
    }
  });

  it("(b2) opposite transfers of the whole stock of each store: never a 500, the total holds", async () => {
    const batchId = await stocked(8);
    await stockInto(storeB, batchId, 8);
    const results = await Promise.allSettled([
      stockTransferService.save(actor, transferOf(batchId, 8)),
      stockTransferService.save(actor, transferOf(batchId, 8, { fromDepartmentId: storeB, toDepartmentId: storeA })),
    ]);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ status: 400 });
    }
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await total(batchId)).toBe(16);
    expect(await negativeRows(batchId)).toBe(0);
  });
});

describe("stock transfer: refusals", () => {
  it("(c) refuses more than the source holds, naming the item and batch, and writes nothing", async () => {
    const batchId = await stocked(10);
    const data = transferOf(batchId, 11);
    await expect(stockTransferService.save(actor, data)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/only 10 TAB in .* \(11 entered\)/) });
    expect(await held(batchId, storeA)).toBe(10);
    expect(await held(batchId, storeB)).toBe(0);
    expect(await transfersWithKey(data.requestId)).toBe(0);
    expect(await ledgerSum(batchId, storeA)).toBe(10);
  });

  it("(d) refuses an expired batch even when the store holds enough", async () => {
    const batchId = await stocked(10);
    await db.execute("UPDATE stock_batches SET expiry_date = ? WHERE id = ?", [addDays(today, -1), batchId]);
    const data = transferOf(batchId, 2);
    await expect(stockTransferService.save(actor, data)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/expired and cannot be transferred/) });
    expect(await held(batchId, storeA)).toBe(10);
    expect(await transfersWithKey(data.requestId)).toBe(0);
    // The screen does not offer it either.
    const options = await stockTransferService.formOptions(actor, { fromDepartmentId: storeA });
    expect(options.batches.some((b) => b.batchId === batchId)).toBe(false);
  });

  it("refuses source = destination, and one batch twice in a payload", async () => {
    const batchId = await stocked(10);
    await expect(stockTransferService.save(actor, transferOf(batchId, 1, { toDepartmentId: storeA }))).rejects.toMatchObject({ status: 400 });
    await expect(stockTransferService.save(actor, transferOf(batchId, 1, { lines: [{ batchId, quantity: 1 }, { batchId, quantity: 2 }] }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/twice/) });
    expect(await total(batchId)).toBe(10);
  });

  it("(e) refuses a department that is not a store, and makes no stock row for it", async () => {
    const batchId = await stocked(10);
    const notAStore = await createDepartment();
    await expect(stockTransferService.save(actor, transferOf(batchId, 1, { toDepartmentId: notAStore }))).rejects.toMatchObject({ status: 400 });
    await expect(stockTransferService.save(actor, transferOf(batchId, 1, { fromDepartmentId: notAStore, toDepartmentId: storeB }))).rejects.toMatchObject({ status: 400 });
    expect(await held(batchId, notAStore)).toBe(0);
    const rows = await one("SELECT COUNT(*) AS n FROM department_stock WHERE department_id = ?", [notAStore]);
    expect(Number(rows.n)).toBe(0);
    expect(await held(batchId, storeA)).toBe(10);
  });

  it("refuses a batch that does not exist", async () => {
    await expect(stockTransferService.save(actor, transferOf(2147483000, 1))).rejects.toMatchObject({ status: 404, code: "BATCH_NOT_FOUND" });
  });
});

describe("stock transfer: repeats and other campuses", () => {
  it("(f) a replay of the same request key returns the same transfer and writes nothing", async () => {
    const batchId = await stocked(10);
    const data = transferOf(batchId, 4);
    const first = await stockTransferService.save(actor, data);
    const again = await stockTransferService.save(actor, data);
    expect(again).toMatchObject({ id: first.id, transferNo: first.transferNo, replay: true });
    expect(await held(batchId, storeA)).toBe(6);
    expect(await held(batchId, storeB)).toBe(4);
    expect(await total(batchId)).toBe(10);
    expect(await transfersWithKey(data.requestId)).toBe(1);
    const rows = await one("SELECT COUNT(*) AS n FROM stock_ledger WHERE source_type = 'STOCK_TRANSFER' AND source_id = ? AND batch_id = ?", [first.id, batchId]);
    expect(Number(rows.n)).toBe(2);
  });

  it("(f) two submits of one request key at the same moment return the same transfer id (a part and the whole stock)", async () => {
    for (const quantity of [3, 10]) {
      const batchId = await stocked(10);
      const data = transferOf(batchId, quantity);
      const [a, b] = await Promise.all([stockTransferService.save(actor, data), stockTransferService.save(actor, data)]);
      expect(a.id).toBe(b.id);
      expect(a.transferNo).toBe(b.transferNo);
      expect(await held(batchId, storeB)).toBe(quantity);
      expect(await total(batchId)).toBe(10);
      expect(await transfersWithKey(data.requestId)).toBe(1);
    }
  });

  it("(g) a user of another campus cannot move this campus's stock nor read its transfer", async () => {
    const batchId = await stocked(10);
    const made = await stockTransferService.save(actor, transferOf(batchId, 2));
    const [created] = await db.execute("INSERT INTO campuses (code, name) VALUES (?, 'Other campus')", [unique("TR").slice(0, 30)]);
    const otherId = Number(created.insertId);
    const other = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: otherId }), otherId);
    // This campus's stores are not stores of that campus: refused before any lock.
    await expect(stockTransferService.save(other, transferOf(batchId, 1))).rejects.toMatchObject({ status: 400 });
    await expect(stockTransferService.formOptions(other, { fromDepartmentId: storeA })).rejects.toMatchObject({ status: 400 });
    await expect(stockTransferService.get(other, made.id)).rejects.toMatchObject({ code: "STOCK_TRANSFER_NOT_FOUND", status: 404 });
    await expect(stockTransferService.document(other, made.id)).rejects.toMatchObject({ code: "STOCK_TRANSFER_NOT_FOUND", status: 404 });
    expect(await held(batchId, storeA)).toBe(8);
    expect(await held(batchId, storeB)).toBe(2);
  });
});
