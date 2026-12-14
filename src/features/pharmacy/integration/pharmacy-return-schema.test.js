// Migration 0152 against the real schema (the throwaway test database, rebuilt from every migration): pharmacy sale returns, their lines,
// pharmacy_refunds.return_id, the new stock ledger source and the rights (plan-pharmacy-slice4-module-and-sale-return, Task 1). Rows are written
// straight to the tables: the repositories and services come in later tasks. Written, not run: npm run test:integration -- pharmacy-return-schema
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { createStockedItem, mainDepartmentId } from "../../../../test-support/ip-fixtures.js";
import { campusId, closePool, createUserWithRole, one } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// A short unique code for the narrow columns (return_no / sale_no are VARCHAR(20)): process id + time + a counter.
let seq = 0;
const short = (prefix, max = 20) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, max).toUpperCase();

async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

const REFUSED = { code: "ER_CHECK_CONSTRAINT_VIOLATED" };
const DUPLICATE = { code: "ER_DUP_ENTRY" };
const NO_PARENT = { code: "ER_NO_REFERENCED_ROW_2" };

let CAMPUS, USER, STORE, ITEM, BATCH, SALE, SALE_LINE;

// A counter sale of 10 units at 10.00 and 12% GST (taxable 100.00, CGST 6.00, SGST 6.00, total 112.00) with one line.
beforeAll(async () => {
  CAMPUS = await campusId();
  USER = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  STORE = await mainDepartmentId(CAMPUS);
  ({ itemId: ITEM, batchId: BATCH } = await createStockedItem({ quantity: 10 }));
  SALE = await insert(
    `INSERT INTO pharmacy_sales (campus_id, department_id, sale_no, sale_type, sale_date, gross_amount, cgst_total, sgst_total, total_amount, created_by)
     VALUES (?, ?, ?, 'COUNTER', '2026-12-13', '100.00', '6.00', '6.00', '112.00', ?)`,
    [CAMPUS, STORE, short("PS"), USER],
  );
  SALE_LINE = await insert(
    `INSERT INTO pharmacy_sale_lines (sale_id, line_no, item_id, batch_id, item_code, item_name, batch_no, quantity, rate, amount, net_amount,
       gst_rate, taxable_amount, cgst_amount, sgst_amount)
     VALUES (?, 1, ?, ?, 'ITC', 'IT return item', 'B1', 10, '10.00', '100.00', '100.00', '12.00', '100.00', '6.00', '6.00')`,
    [SALE, ITEM, BATCH],
  );
});

const RETURN_SQL = `INSERT INTO pharmacy_sale_returns (campus_id, department_id, sale_id, return_no, return_date, reason,
                      taxable_total, cgst_total, sgst_total, round_off, total_amount, request_id, created_by)
                    VALUES (?, ?, ?, ?, '2026-12-13', 'Wrong medicine', ?, ?, ?, ?, ?, ?, ?)`;
const RETURN_LINE_SQL = `INSERT INTO pharmacy_sale_return_lines (return_id, line_no, sale_line_id, item_id, batch_id, quantity,
                           taxable_amount, cgst_amount, sgst_amount, line_total)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

// A return of 5 units: taxable 50.00, CGST 3.00, SGST 3.00, total 56.00 (override any of the money figures to build a bad row).
const newReturn = ({ returnNo = short("CN"), requestId = null, money = ["50.00", "3.00", "3.00", "0.00", "56.00"] } = {}) =>
  insert(RETURN_SQL, [CAMPUS, STORE, SALE, returnNo, ...money, requestId, USER]);
const newReturnLine = (returnId, { lineNo = 1, quantity = 5, money = ["50.00", "3.00", "3.00", "56.00"] } = {}) =>
  insert(RETURN_LINE_SQL, [returnId, lineNo, SALE_LINE, ITEM, BATCH, quantity, ...money]);

describe("pharmacy_sale_returns and pharmacy_sale_return_lines (migration 0152)", () => {
  it("stores a return and its line", async () => {
    const returnId = await newReturn();
    const lineId = await newReturnLine(returnId);
    const header = await one("SELECT department_id, total_amount, round_off, request_id FROM pharmacy_sale_returns WHERE id = ?", [returnId]);
    expect(header).toMatchObject({ department_id: STORE, total_amount: "56.00", round_off: "0.00", request_id: null });
    const line = await one("SELECT quantity, taxable_amount, line_total FROM pharmacy_sale_return_lines WHERE id = ?", [lineId]);
    expect(line).toMatchObject({ quantity: 5, taxable_amount: "50.00", line_total: "56.00" });
  });

  it("refuses a total that is not taxable + CGST + SGST + round-off, and a round-off beyond half a rupee; a signed round-off is allowed", async () => {
    await expect(newReturn({ money: ["50.00", "3.00", "3.00", "0.00", "57.00"] })).rejects.toMatchObject(REFUSED);
    await expect(newReturn({ money: ["50.00", "3.00", "3.00", "0.60", "56.60"] })).rejects.toMatchObject(REFUSED);
    // 56.40 of taxable + tax, rounded down by 0.40 to 56.00.
    expect(await newReturn({ money: ["50.40", "3.00", "3.00", "-0.40", "56.00"] })).toBeGreaterThan(0);
  });

  it("refuses a negative amount on the header", async () => {
    await expect(newReturn({ money: ["-50.00", "3.00", "3.00", "0.00", "-44.00"] })).rejects.toMatchObject(REFUSED);
  });

  it("refuses a second return with the same number in the campus", async () => {
    const returnNo = short("CN");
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

  it("refuses a line with a zero quantity", async () => {
    const returnId = await newReturn();
    await expect(newReturnLine(returnId, { quantity: 0 })).rejects.toMatchObject(REFUSED);
  });

  it("refuses a line total that is not taxable + CGST + SGST, and a negative line amount", async () => {
    const returnId = await newReturn();
    await expect(newReturnLine(returnId, { money: ["50.00", "3.00", "3.00", "57.00"] })).rejects.toMatchObject(REFUSED);
    await expect(newReturnLine(returnId, { money: ["-50.00", "3.00", "3.00", "-44.00"] })).rejects.toMatchObject(REFUSED);
  });

  it("refuses the same line number twice on one return", async () => {
    const returnId = await newReturn();
    await newReturnLine(returnId, { lineNo: 1 });
    await expect(newReturnLine(returnId, { lineNo: 1 })).rejects.toMatchObject(DUPLICATE);
  });

  it("refuses a return against a sale, a sale line or a batch that does not exist", async () => {
    await expect(insert(RETURN_SQL, [CAMPUS, STORE, 999999999, short("CN"), "50.00", "3.00", "3.00", "0.00", "56.00", null, USER])).rejects.toMatchObject(NO_PARENT);
    const returnId = await newReturn();
    await expect(insert(RETURN_LINE_SQL, [returnId, 1, 999999999, ITEM, BATCH, 5, "50.00", "3.00", "3.00", "56.00"])).rejects.toMatchObject(NO_PARENT);
    await expect(insert(RETURN_LINE_SQL, [returnId, 1, SALE_LINE, ITEM, 999999999, 5, "50.00", "3.00", "3.00", "56.00"])).rejects.toMatchObject(NO_PARENT);
  });
});

describe("pharmacy_refunds.return_id (migration 0152)", () => {
  const REFUND_SQL = "INSERT INTO pharmacy_refunds (campus_id, sale_id, return_id, amount, mode, refunded_by) VALUES (?, ?, ?, '56.00', 'CASH', ?)";

  it("keeps a refund with no return valid (NULL) and links a refund to a return", async () => {
    const plain = await insert(REFUND_SQL, [CAMPUS, SALE, null, USER]);
    expect(await one("SELECT return_id FROM pharmacy_refunds WHERE id = ?", [plain])).toMatchObject({ return_id: null });
    const returnId = await newReturn();
    const linked = await insert(REFUND_SQL, [CAMPUS, SALE, returnId, USER]);
    expect(await one("SELECT return_id FROM pharmacy_refunds WHERE id = ?", [linked])).toMatchObject({ return_id: returnId });
  });

  it("refuses a refund linked to a return that does not exist", async () => {
    await expect(insert(REFUND_SQL, [CAMPUS, SALE, 999999999, USER])).rejects.toMatchObject(NO_PARENT);
  });
});

describe("stock_ledger source_type (migration 0152)", () => {
  it("has PHARMACY_SALE_RETURN and keeps every earlier source value", async () => {
    const row = await one("SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_ledger' AND COLUMN_NAME = 'source_type'");
    const values = [...String(row.type).matchAll(/'([^']+)'/g)].map((m) => m[1]);
    for (const value of ["PURCHASE_RECEIPT", "ADJUSTMENT", "PHARMACY_SALE", "IP_MEDICINE", "STOCK_TRANSFER", "PURCHASE_RETURN", "PHARMACY_SALE_RETURN"]) {
      expect(values, value).toContain(value);
    }
  });
});

describe("Pharmacy sale return rights (migration 0152)", () => {
  const CODES = ["PHARM.RETURN.ACCESS", "PHARM.RETURN.ADD", "PHARM.RETURN.PRINT", "PHARM.RETURN.VIEW"];

  it("has the four permission codes in the PHARM module", async () => {
    const [rows] = await db.query("SELECT code, module FROM permissions WHERE code LIKE 'PHARM.RETURN.%'");
    expect(rows.map((r) => r.code).sort()).toEqual(CODES);
    for (const row of rows) expect(row.module, row.code).toBe("PHARM");
  });

  // On a test database migrated while empty the roles are made by the seed after 0152 ran, so these rows come from the permission catalogue the
  // seed reads; on a live database 0152's own INSERT IGNORE grants them.
  it("ADMIN and SUPER_ADMIN hold them", async () => {
    for (const role of ["ADMIN", "SUPER_ADMIN"]) {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE r.code = ? AND p.code LIKE 'PHARM.RETURN.%'`,
        [role],
      );
      expect(rows.map((r) => r.code).sort(), role).toEqual(CODES);
    }
  });

  // Only the two administrator roles are checked: other roles in a shared test database may be made by other tests with a partial set of rights.
  it("ADMIN and SUPER_ADMIN hold PHARM.ACCESS (the Pharmacy module gate)", async () => {
    const [rows] = await db.query(
      `SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
        WHERE r.code IN ('ADMIN', 'SUPER_ADMIN') AND p.code = 'PHARM.ACCESS'`,
    );
    expect(rows.map((r) => r.code).sort()).toEqual(["ADMIN", "SUPER_ADMIN"]);
  });
});
