// Migration 0151 against the real schema (the throwaway test database, rebuilt from every migration): purchase returns, their lines, stock
// transfers, their lines and the rights (plan-purchase-slice3-return-transfer, Task 1, Step 4). Rows are written straight to the tables: the
// repositories and services come in later tasks. Written, not run: npm run test:integration -- return-transfer-schema
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { createStockedItem, mainDepartmentId } from "../../../../test-support/ip-fixtures.js";
import { campusId, closePool, createUserWithRole, one } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// A short unique code for the narrow columns (return_no / transfer_no are VARCHAR(20), supplier code 10): process id + time + a counter.
let seq = 0;
const short = (prefix, max = 10) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, max).toUpperCase();

async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

const REFUSED = { code: "ER_CHECK_CONSTRAINT_VIOLATED" };
const DUPLICATE = { code: "ER_DUP_ENTRY" };

let CAMPUS, USER, SUPPLIER, STORE, OTHER_STORE, ITEM, BATCH, RECEIPT, RECEIPT_LINE;

// A goods receipt of 10 units at 10.00 and 12% GST inside the state (taxable 100.00, CGST 6.00, SGST 6.00, total 112.00) with one line.
beforeAll(async () => {
  CAMPUS = await campusId();
  USER = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  STORE = await mainDepartmentId(CAMPUS);
  const org = await one("SELECT organization_id AS id FROM departments WHERE id = ?", [STORE]);
  OTHER_STORE = await insert("INSERT INTO departments (organization_id, code, name, is_store) VALUES (?, ?, ?, 1)", [org.id, short("RT", 10), `IT return store ${short("N", 12)}`]);
  const supplierCode = short("S");
  SUPPLIER = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [CAMPUS, supplierCode, `IT return supplier ${supplierCode}`]);
  ({ itemId: ITEM, batchId: BATCH } = await createStockedItem({ quantity: 10 }));
  RECEIPT = await insert(
    `INSERT INTO purchase_receipts (campus_id, receipt_no, receipt_type, supplier_id, department_id, supplier_invoice_no, invoice_date, receipt_date,
       taxable_total, cgst_total, sgst_total, total_amount, created_by)
     VALUES (?, ?, 'DIRECT', ?, ?, ?, '2026-12-13', '2026-12-13', '100.00', '6.00', '6.00', '112.00', ?)`,
    [CAMPUS, short("GR", 20), SUPPLIER, STORE, short("INV", 40), USER],
  );
  RECEIPT_LINE = await insert(
    `INSERT INTO purchase_receipt_lines (receipt_id, line_no, item_id, batch_id, quantity, unit_cost, mrp, gst_rate, line_amount, taxable_amount,
       cgst_amount, sgst_amount, line_total)
     VALUES (?, 1, ?, ?, 10, '10.00', '12.00', '12.00', '100.00', '100.00', '6.00', '6.00', '112.00')`,
    [RECEIPT, ITEM, BATCH],
  );
});

const RETURN_SQL = `INSERT INTO purchase_returns (campus_id, return_no, receipt_id, supplier_id, department_id, return_date, reason,
                      taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, request_id, created_by)
                    VALUES (?, ?, ?, ?, ?, '2026-12-13', 'Damaged on arrival', ?, ?, ?, ?, ?, ?, ?, ?)`;
const RETURN_LINE_SQL = `INSERT INTO purchase_return_lines (return_id, line_no, receipt_line_id, item_id, batch_id, quantity, credit_quantity, unit_cost,
                           gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
                         VALUES (?, ?, ?, ?, ?, ?, ?, '10.00', '12.00', ?, ?, ?, ?, ?)`;

// A return of 5 units: taxable 50.00, CGST 3.00, SGST 3.00, total 56.00 (override any of the money figures to build a bad row).
const newReturn = ({ returnNo = short("DN", 20), requestId = null, money = ["50.00", "3.00", "3.00", "0.00", "0.00", "56.00"] } = {}) =>
  insert(RETURN_SQL, [CAMPUS, returnNo, RECEIPT, SUPPLIER, STORE, ...money, requestId, USER]);
const newReturnLine = (returnId, { lineNo = 1, quantity = 5, credit = 5, money = ["50.00", "3.00", "3.00", "0.00", "56.00"] } = {}) =>
  insert(RETURN_LINE_SQL, [returnId, lineNo, RECEIPT_LINE, ITEM, BATCH, quantity, credit, ...money]);

const TRANSFER_SQL = `INSERT INTO stock_transfers (campus_id, transfer_no, from_department_id, to_department_id, transfer_date, request_id, created_by)
                      VALUES (?, ?, ?, ?, '2026-12-13', ?, ?)`;
const newTransfer = ({ transferNo = short("ST", 20), from = STORE, to = OTHER_STORE, requestId = null } = {}) =>
  insert(TRANSFER_SQL, [CAMPUS, transferNo, from, to, requestId, USER]);

describe("purchase_returns and purchase_return_lines (migration 0151)", () => {
  it("stores a return and its line", async () => {
    const returnId = await newReturn();
    const lineId = await newReturnLine(returnId);
    const header = await one("SELECT total_amount, round_off, discount_total, supplier_credit_note_no, request_id FROM purchase_returns WHERE id = ?", [returnId]);
    expect(header).toMatchObject({ total_amount: "56.00", round_off: "0.00", discount_total: "0.00", supplier_credit_note_no: null, request_id: null });
    const line = await one("SELECT quantity, credit_quantity, gst_rate, line_total FROM purchase_return_lines WHERE id = ?", [lineId]);
    expect(line).toMatchObject({ quantity: 5, credit_quantity: 5, gst_rate: "12.00", line_total: "56.00" });
  });

  it("refuses a total that is not taxable + tax + round-off, and a round-off beyond half a rupee; a signed round-off is allowed", async () => {
    await expect(newReturn({ money: ["50.00", "3.00", "3.00", "0.00", "0.00", "57.00"] })).rejects.toMatchObject(REFUSED);
    await expect(newReturn({ money: ["50.00", "3.00", "3.00", "0.00", "0.60", "56.60"] })).rejects.toMatchObject(REFUSED);
    // 56.40 of taxable + tax, rounded down by 0.40 to 56.00.
    expect(await newReturn({ money: ["50.40", "3.00", "3.00", "0.00", "-0.40", "56.00"] })).toBeGreaterThan(0);
  });

  it("refuses a second return with the same number in the campus", async () => {
    const returnNo = short("DN", 20);
    await newReturn({ returnNo });
    await expect(newReturn({ returnNo })).rejects.toMatchObject(DUPLICATE);
  });

  it("refuses a second return with the same request key in the campus; a return with no key is never refused", async () => {
    const requestId = crypto.randomUUID();
    await newReturn({ requestId });
    await expect(newReturn({ requestId })).rejects.toMatchObject(DUPLICATE);
    expect(await newReturn()).toBeGreaterThan(0);
    expect(await newReturn()).toBeGreaterThan(0);
  });

  it("refuses a line whose credit quantity is more than the quantity returned; equal and zero are allowed", async () => {
    const returnId = await newReturn();
    await expect(newReturnLine(returnId, { quantity: 5, credit: 6 })).rejects.toMatchObject(REFUSED);
    expect(await newReturnLine(returnId, { lineNo: 1, quantity: 5, credit: 5 })).toBeGreaterThan(0);
    // All five units were free units: no credit, so no money.
    expect(await newReturnLine(returnId, { lineNo: 2, quantity: 5, credit: 0, money: ["0.00", "0.00", "0.00", "0.00", "0.00"] })).toBeGreaterThan(0);
  });

  it("refuses a line with a zero quantity", async () => {
    const returnId = await newReturn();
    await expect(newReturnLine(returnId, { quantity: 0, credit: 0 })).rejects.toMatchObject(REFUSED);
  });

  it("refuses a line total that is not taxable + CGST + SGST + IGST", async () => {
    const returnId = await newReturn();
    await expect(newReturnLine(returnId, { money: ["50.00", "3.00", "3.00", "0.00", "57.00"] })).rejects.toMatchObject(REFUSED);
  });

  it("refuses a line with IGST together with CGST or SGST; a pure IGST line is allowed", async () => {
    const returnId = await newReturn();
    await expect(newReturnLine(returnId, { money: ["50.00", "3.00", "0.00", "6.00", "59.00"] })).rejects.toMatchObject(REFUSED);
    await expect(newReturnLine(returnId, { money: ["50.00", "0.00", "3.00", "6.00", "59.00"] })).rejects.toMatchObject(REFUSED);
    expect(await newReturnLine(returnId, { money: ["50.00", "0.00", "0.00", "6.00", "56.00"] })).toBeGreaterThan(0);
  });

  it("refuses the same line number twice on one return", async () => {
    const returnId = await newReturn();
    await newReturnLine(returnId, { lineNo: 1 });
    await expect(newReturnLine(returnId, { lineNo: 1 })).rejects.toMatchObject(DUPLICATE);
  });

  it("refuses a return against a receipt, a receipt line or a batch that does not exist", async () => {
    await expect(insert(RETURN_SQL, [CAMPUS, short("DN", 20), 999999999, SUPPLIER, STORE, "50.00", "3.00", "3.00", "0.00", "0.00", "56.00", null, USER])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    const returnId = await newReturn();
    await expect(insert(RETURN_LINE_SQL, [returnId, 1, 999999999, ITEM, BATCH, 5, 5, "50.00", "3.00", "3.00", "0.00", "56.00"])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insert(RETURN_LINE_SQL, [returnId, 1, RECEIPT_LINE, ITEM, 999999999, 5, 5, "50.00", "3.00", "3.00", "0.00", "56.00"])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});

describe("stock_transfers and stock_transfer_lines (migration 0151)", () => {
  it("stores a transfer and its line", async () => {
    const transferId = await newTransfer();
    const lineId = await insert("INSERT INTO stock_transfer_lines (transfer_id, line_no, item_id, batch_id, quantity) VALUES (?, 1, ?, ?, 4)", [transferId, ITEM, BATCH]);
    const header = await one("SELECT from_department_id, to_department_id, reason, request_id FROM stock_transfers WHERE id = ?", [transferId]);
    expect(header).toMatchObject({ from_department_id: STORE, to_department_id: OTHER_STORE, reason: null, request_id: null });
    expect(await one("SELECT quantity FROM stock_transfer_lines WHERE id = ?", [lineId])).toMatchObject({ quantity: 4 });
  });

  it("refuses a transfer from a store to itself", async () => {
    await expect(newTransfer({ from: STORE, to: STORE })).rejects.toMatchObject(REFUSED);
  });

  it("refuses a second transfer with the same number or the same request key in the campus", async () => {
    const transferNo = short("ST", 20);
    await newTransfer({ transferNo });
    await expect(newTransfer({ transferNo })).rejects.toMatchObject(DUPLICATE);
    const requestId = crypto.randomUUID();
    await newTransfer({ requestId });
    await expect(newTransfer({ requestId })).rejects.toMatchObject(DUPLICATE);
    expect(await newTransfer()).toBeGreaterThan(0);
    expect(await newTransfer()).toBeGreaterThan(0);
  });

  it("refuses a line with a zero quantity and the same line number twice", async () => {
    const transferId = await newTransfer();
    const lineSql = "INSERT INTO stock_transfer_lines (transfer_id, line_no, item_id, batch_id, quantity) VALUES (?, ?, ?, ?, ?)";
    await expect(insert(lineSql, [transferId, 1, ITEM, BATCH, 0])).rejects.toMatchObject(REFUSED);
    await insert(lineSql, [transferId, 1, ITEM, BATCH, 1]);
    await expect(insert(lineSql, [transferId, 1, ITEM, BATCH, 1])).rejects.toMatchObject(DUPLICATE);
  });
});

describe("Purchase return and transfer rights (migration 0151)", () => {
  const CODES = [
    "PUR.RETURN.ACCESS",
    "PUR.RETURN.ADD",
    "PUR.RETURN.PRINT",
    "PUR.RETURN.VIEW",
    "PUR.TRANSFER.ACCESS",
    "PUR.TRANSFER.ADD",
    "PUR.TRANSFER.PRINT",
    "PUR.TRANSFER.VIEW",
  ];

  it("has the eight permission codes in the PUR module", async () => {
    const [rows] = await db.query("SELECT code, module FROM permissions WHERE code LIKE 'PUR.RETURN.%' OR code LIKE 'PUR.TRANSFER.%'");
    expect(rows.map((r) => r.code).sort()).toEqual(CODES);
    for (const row of rows) expect(row.module, row.code).toBe("PUR");
  });

  // On a test database migrated while empty the roles are made by the seed after 0151 ran, so these rows come from the permission catalogue the
  // seed reads; on a live database 0151's own INSERT IGNORE grants them.
  it("ADMIN and SUPER_ADMIN hold them", async () => {
    for (const role of ["ADMIN", "SUPER_ADMIN"]) {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE r.code = ? AND (p.code LIKE 'PUR.RETURN.%' OR p.code LIKE 'PUR.TRANSFER.%')`,
        [role],
      );
      expect(rows.map((r) => r.code).sort(), role).toEqual(CODES);
    }
  });
});
