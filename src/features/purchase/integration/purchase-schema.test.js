// Migration 0150 against the real schema (the throwaway test database, rebuilt from every migration): purchase orders and their lines, the
// receipt columns and the Purchase rights (plan-purchase-slice2-purchase, Task 1, Step 3). Rows are written straight to the tables: the
// repositories and services come in later tasks.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { mainDepartmentId } from "../../../../test-support/ip-fixtures.js";
import { campusId, closePool, createUserWithRole, one } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// A short unique code for the narrow columns (po_no is VARCHAR(20), supplier / category codes 10): process id + time + a counter.
let seq = 0;
const short = (prefix, max = 10) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, max).toUpperCase();

async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

const PO_SQL = `INSERT INTO purchase_orders (campus_id, po_no, po_type, supplier_id, department_id, po_date, status, supply_type,
                  subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, request_id, created_by)
                VALUES (?, ?, 'REGULAR', ?, ?, '2026-12-13', 'DRAFT', 'INTRA', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`;
const LINE_SQL = `INSERT INTO purchase_order_lines (po_id, line_no, item_id, hsn_code, ordered_quantity, received_quantity, unit_cost, discount_percent,
                    gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
                  VALUES (?, ?, ?, '30049099', ?, ?, '10.00', '0.00', '12.00', '100.00', '6.00', '6.00', '0.00', '112.00')`;

let CAMPUS, USER, SUPPLIER, STORE, ITEM;
beforeAll(async () => {
  CAMPUS = await campusId();
  USER = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  STORE = await mainDepartmentId(CAMPUS);
  const supplierCode = short("S");
  SUPPLIER = await insert("INSERT INTO suppliers (campus_id, code, name, state_code) VALUES (?, ?, ?, '32')", [CAMPUS, supplierCode, `IT purchase supplier ${supplierCode}`]);
  const categoryCode = short("K");
  const category = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, categoryCode, `IT purchase category ${categoryCode}`]);
  const itemCode = short("M", 15);
  ITEM = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [CAMPUS, itemCode, `IT purchase item ${itemCode}`, category]);
});

// A draft PO for 10 x 10.00 at 12% GST inside the state: taxable 100.00, CGST 6.00, SGST 6.00, total 112.00.
const newPo = (poNo = short("PO", 20), requestId = null) => insert(PO_SQL, [CAMPUS, poNo, SUPPLIER, STORE, "100.00", "0.00", "100.00", "6.00", "6.00", "0.00", "112.00", requestId, USER]);

describe("purchase_orders and purchase_order_lines (migration 0150)", () => {
  it("stores a draft PO and its line", async () => {
    const poId = await newPo();
    const lineId = await insert(LINE_SQL, [poId, 1, ITEM, 10, 0]);
    const po = await one("SELECT status, supply_type, total_amount, round_off, issued_at FROM purchase_orders WHERE id = ?", [poId]);
    expect(po).toMatchObject({ status: "DRAFT", supply_type: "INTRA", total_amount: "112.00", round_off: "0.00", issued_at: null });
    const line = await one("SELECT ordered_quantity, received_quantity, line_total FROM purchase_order_lines WHERE id = ?", [lineId]);
    expect(line).toMatchObject({ ordered_quantity: 10, received_quantity: 0, line_total: "112.00" });
  });

  it("refuses a line whose received quantity is more than the ordered quantity", async () => {
    const poId = await newPo();
    await expect(insert(LINE_SQL, [poId, 1, ITEM, 5, 6])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    // Receiving exactly the ordered quantity is allowed.
    expect(await insert(LINE_SQL, [poId, 2, ITEM, 5, 5])).toBeGreaterThan(0);
  });

  it("refuses a second PO with the same number in the campus", async () => {
    const poNo = short("PO", 20);
    await newPo(poNo);
    await expect(newPo(poNo)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses a second PO with the same request key in the campus (a double click makes one PO); a PO with no key is never refused", async () => {
    const requestId = crypto.randomUUID();
    await newPo(undefined, requestId);
    await expect(newPo(undefined, requestId)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await newPo()).toBeGreaterThan(0);
    expect(await newPo()).toBeGreaterThan(0);
  });

  it("refuses a total that is not taxable + tax + round-off, and a round-off beyond half a rupee", async () => {
    await expect(insert(PO_SQL, [CAMPUS, short("PO", 20), SUPPLIER, STORE, "100.00", "0.00", "100.00", "6.00", "6.00", "0.00", "113.00", null, USER])).rejects.toMatchObject({
      code: "ER_CHECK_CONSTRAINT_VIOLATED",
    });
    await expect(insert(PO_SQL, [CAMPUS, short("PO", 20), SUPPLIER, STORE, "100.00", "0.00", "100.00", "6.00", "6.00", "0.60", "112.60", null, USER])).rejects.toMatchObject({
      code: "ER_CHECK_CONSTRAINT_VIOLATED",
    });
    // A negative round-off is allowed: 100.40 + 0 tax - 0.40 = 100.00.
    expect(await insert(PO_SQL, [CAMPUS, short("PO", 20), SUPPLIER, STORE, "100.40", "0.00", "100.40", "0.00", "0.00", "-0.40", "100.00", null, USER])).toBeGreaterThan(0);
  });

  it("refuses a GST rate above 100", async () => {
    const poId = await newPo();
    await expect(
      db.execute(
        `INSERT INTO purchase_order_lines (po_id, line_no, item_id, ordered_quantity, unit_cost, gst_rate, taxable_amount, line_total)
         VALUES (?, 1, ?, 1, '1.00', '101.00', '1.00', '1.00')`,
        [poId, ITEM],
      ),
    ).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });
});

describe("purchase_receipts and purchase_receipt_lines (migration 0150)", () => {
  it("has the new receipt and line columns, with department_id required", async () => {
    const [cols] = await db.query(
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, IS_NULLABLE AS n, COLUMN_DEFAULT AS d FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('purchase_receipts', 'purchase_receipt_lines')`,
    );
    const col = (t, c) => cols.find((x) => x.t === t && x.c === c);
    for (const c of ["receipt_type", "po_id", "department_id", "supply_type", "request_id", "discount_total", "taxable_total", "cgst_total", "sgst_total", "igst_total", "round_off"]) {
      expect(col("purchase_receipts", c), c).toBeTruthy();
    }
    for (const c of ["po_line_id", "free_quantity", "discount_percent", "hsn_code", "taxable_amount", "cgst_amount", "sgst_amount", "igst_amount", "line_total"]) {
      expect(col("purchase_receipt_lines", c), c).toBeTruthy();
    }
    expect(col("purchase_receipts", "department_id").n).toBe("NO");
    expect(col("purchase_receipts", "receipt_type").d).toBe("DIRECT");
  });

  it("a PO receipt needs a PO and a direct receipt must not name one", async () => {
    const insertReceipt = (type, poId) =>
      insert(
        `INSERT INTO purchase_receipts (campus_id, receipt_no, receipt_type, po_id, supplier_id, department_id, supplier_invoice_no, invoice_date, receipt_date,
           taxable_total, total_amount, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-13', '2026-12-13', '0.00', '0.00', ?)`,
        [CAMPUS, short("GR", 20), type, poId, SUPPLIER, STORE, short("INV", 40), USER],
      );
    const poId = await newPo();
    await expect(insertReceipt("PO", null)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertReceipt("DIRECT", poId)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    expect(await insertReceipt("PO", poId)).toBeGreaterThan(0);
    expect(await insertReceipt("DIRECT", null)).toBeGreaterThan(0);
  });
});

describe("Purchase rights (migration 0150)", () => {
  const CODES = [
    "PUR.ACCESS",
    "PUR.GRN.ACCESS",
    "PUR.GRN.ADD",
    "PUR.GRN.PRINT",
    "PUR.GRN.VIEW",
    "PUR.PO.ACCESS",
    "PUR.PO.ADD",
    "PUR.PO.CANCEL.ADD",
    "PUR.PO.CLOSE.ADD",
    "PUR.PO.EDIT",
    "PUR.PO.PRINT",
    "PUR.PO.VIEW",
    "PUR.REORDER.ACCESS",
    "PUR.REORDER.ADD",
    // migration 0151
    "PUR.RETURN.ACCESS",
    "PUR.RETURN.ADD",
    "PUR.RETURN.PRINT",
    "PUR.RETURN.VIEW",
    "PUR.TRANSFER.ACCESS",
    "PUR.TRANSFER.ADD",
    "PUR.TRANSFER.PRINT",
    "PUR.TRANSFER.VIEW",
  ];

  it("has every Purchase permission code", async () => {
    const [rows] = await db.query("SELECT code FROM permissions WHERE code LIKE 'PUR.%'");
    expect(rows.map((r) => r.code).sort()).toEqual(CODES);
    expect(CODES).toHaveLength(22); // 0150: PUR.ACCESS + 7 PO + 2 reorder + 4 GRN = 14; 0151: 4 return + 4 transfer
  });

  // On a test database migrated while empty the roles are made by the seed after 0150 ran, so these rows come from the permission catalogue the
  // seed reads; on a live database 0150's own INSERT IGNORE grants them.
  it("ADMIN and SUPER_ADMIN hold every Purchase right", async () => {
    for (const role of ["ADMIN", "SUPER_ADMIN"]) {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE r.code = ? AND p.code LIKE 'PUR.%'`,
        [role],
      );
      expect(rows.map((r) => r.code).sort(), role).toEqual(CODES);
    }
  });
});
