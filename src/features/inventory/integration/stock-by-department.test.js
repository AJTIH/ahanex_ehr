// Stock held by department (plan-purchase-slice1-foundation, Task 2 and Task 8, Review Focus 1, 2, 3 and 7).
//  1. Migration 0147 on data in the OLD two-tier shape: a scratch database (its own, dropped afterwards) is built from the migrations before 0146,
//     filled with central stock (stock_batches.qty_on_hand + central stock_ledger rows) and department stock (department_stock +
//     department_stock_ledger), then 0146 and 0147 are applied. The shared test database cannot be used for this: it is migrated while empty.
//  2. Rows written through the department-aware stock service (Task 4 API) on the shared test database keep, per department and batch,
//     SUM(stock_ledger.quantity) = department_stock.qty_on_hand.
//  3. Pharmacy sales through pharmacyService draw from the pharmacy's store only (never MAIN), two sales of the last unit never oversell,
//     and a cancelled sale's stock goes back to the store the sale drew from even when the store map has changed since.
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import { stockService } from "@/features/inventory/services/stockService";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { ipActor, mainDepartmentId, stockInto } from "../../../../test-support/ip-fixtures.js";
import { connect } from "../../../../test-support/test-database.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const MIGRATIONS_DIR = path.resolve("database/migrations");
const readMigration = (file) => fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8");

// The scratch database: next to the shared test database, and like it refused unless the name ends in "_test" and is not DB_NAME's own.
function scratchDatabaseName() {
  const base = process.env.DB_NAME || "chams_test";
  const name = `${base.replace(/_test$/, "")}_m0147_test`;
  if (!/^[A-Za-z0-9_]+_test$/.test(name) || name === base) throw new Error(`Refusing to use "${name}" as a scratch database.`);
  return name;
}

describe("migration 0147 on stock in the old two-tier shape", () => {
  const scratch = scratchDatabaseName();
  let conn;
  const ids = {};

  const insert = async (sql, params) => Number((await conn.query(sql, params))[0].insertId);
  const row = async (sql, params = []) => (await conn.query(sql, params))[0][0] ?? null;
  const rows = async (sql, params = []) => (await conn.query(sql, params))[0];
  const apply = async (file) => conn.query(await readMigration(file));
  const qty = async (departmentId, batchId) => {
    const r = await row("SELECT qty_on_hand AS q FROM department_stock WHERE department_id = ? AND batch_id = ?", [departmentId, batchId]);
    return r ? Number(r.q) : null;
  };
  const hasColumn = async (table, column) =>
    Number((await row("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?", [table, column])).n) > 0;
  const hasTable = async (table) => Number((await row("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table])).n) > 0;

  beforeAll(async () => {
    conn = await connect();
    await conn.query(`DROP DATABASE IF EXISTS \`${scratch}\``);
    await conn.query(`CREATE DATABASE \`${scratch}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await conn.query(`USE \`${scratch}\``);
    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files.filter((f) => f < "0146")) await apply(file);

    // Campus 1: a department coded MAIN that was already stockable (0146 reuses it) and a stockable ward.
    ids.campus1 = await insert("INSERT INTO campuses (code, name) VALUES ('C1', 'Campus one')");
    const org1 = await insert("INSERT INTO organizations (campus_id, code, name) VALUES (?, 'ORG1', 'Organization one')", [ids.campus1]);
    ids.main1 = await insert("INSERT INTO departments (organization_id, code, name, is_stockable) VALUES (?, 'MAIN', 'Main (old stockable)', 1)", [org1]);
    ids.ward = await insert("INSERT INTO departments (organization_id, code, name, is_stockable) VALUES (?, 'WARD', 'Ward', 1)", [org1]);
    ids.user = await insert("INSERT INTO users (username, display_name, password_hash) VALUES ('m0147', 'Migration test', 'x')");
    const cat1 = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, 'MED', 'Medicines')", [ids.campus1]);
    ids.item1 = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, 'PCM', 'Paracetamol', ?, 'TAB')", [ids.campus1, cat1]);

    // Batch B1. Central ledger: received 20, issued 5 to the ward, issued 2 to MAIN-the-department, sold 3 -> central 10.
    ids.b1 = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, 'B1', '2099-01-01', 2, 5, 10)", [ids.campus1, ids.item1]);
    // Batch B0: nothing on hand (MAIN still gets a row at 0).
    ids.b0 = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, 'B0', '2099-01-01', 2, 5, 0)", [ids.campus1, ids.item1]);
    ids.a1 = await insert("INSERT INTO stock_adjustments (campus_id, item_id, batch_id, kind, quantity, reason, created_by) VALUES (?, ?, ?, 'ISSUE', 5, 'To ward', ?)", [ids.campus1, ids.item1, ids.b1, ids.user]);
    ids.a2 = await insert("INSERT INTO stock_adjustments (campus_id, item_id, batch_id, kind, quantity, reason, created_by) VALUES (?, ?, ?, 'ISSUE', 2, 'To main', ?)", [ids.campus1, ids.item1, ids.b1, ids.user]);
    ids.sale = await insert(
      "INSERT INTO pharmacy_sales (campus_id, sale_no, sale_type, sale_date, gross_amount, total_amount, created_by) VALUES (?, 'PS1', 'COUNTER', '2026-01-04', 15, 15, ?)",
      [ids.campus1, ids.user],
    );
    const ledger = "INSERT INTO stock_ledger (campus_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
    await conn.query(ledger, [ids.campus1, ids.item1, ids.b1, "RECEIPT", 20, 20, "PURCHASE_RECEIPT", 1, null, "2026-01-01 09:00:00.000", ids.user]);
    await conn.query(ledger, [ids.campus1, ids.item1, ids.b1, "ISSUE", -5, 15, "ADJUSTMENT", ids.a1, "To ward", "2026-01-02 10:00:00.000", ids.user]);
    await conn.query(ledger, [ids.campus1, ids.item1, ids.b1, "ISSUE", -2, 13, "ADJUSTMENT", ids.a2, "To main", "2026-01-03 10:00:00.000", ids.user]);
    await conn.query(ledger, [ids.campus1, ids.item1, ids.b1, "SALE", -3, 10, "PHARMACY_SALE", ids.sale, "Sale PS1", "2026-01-04 11:00:00.000", ids.user]);

    // Department tier: the ward holds 5 and MAIN-the-department 2 of B1, each with its old department ledger row.
    await conn.query("INSERT INTO department_stock (campus_id, department_id, batch_id, qty_on_hand) VALUES (?, ?, ?, 5), (?, ?, ?, 2)", [ids.campus1, ids.ward, ids.b1, ids.campus1, ids.main1, ids.b1]);
    const deptLedger =
      "INSERT INTO department_stock_ledger (campus_id, department_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_at, created_by) VALUES (?, ?, ?, ?, 'TRANSFER_IN', ?, ?, 'STOCK_ADJUSTMENT', ?, ?, ?, ?)";
    await conn.query(deptLedger, [ids.campus1, ids.ward, ids.item1, ids.b1, 5, 5, ids.a1, "To ward", "2026-01-02 10:00:00.000", ids.user]);
    await conn.query(deptLedger, [ids.campus1, ids.main1, ids.item1, ids.b1, 2, 2, ids.a2, "To main", "2026-01-03 10:00:00.000", ids.user]);

    // Campus 2: no MAIN yet (0146 creates it), batch B2 with 4 in the central store.
    ids.campus2 = await insert("INSERT INTO campuses (code, name) VALUES ('C2', 'Campus two')");
    await insert("INSERT INTO organizations (campus_id, code, name) VALUES (?, 'ORG2', 'Organization two')", [ids.campus2]);
    const cat2 = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, 'MED', 'Medicines')", [ids.campus2]);
    const item2 = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, 'PCM', 'Paracetamol', ?, 'TAB')", [ids.campus2, cat2]);
    ids.b2 = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, 'B2', '2099-01-01', 2, 5, 4)", [ids.campus2, item2]);
    await conn.query(ledger, [ids.campus2, item2, ids.b2, "RECEIPT", 4, 4, "PURCHASE_RECEIPT", 2, null, "2026-01-05 09:00:00.000", ids.user]);

    // Campus 4: INACTIVE, with an active organization and a batch (zero on hand, no ledger rows): 0146 must still give it a Main store,
    // because 0147 needs one for every campus that holds stock data. It starts with an INACTIVE department coded MAIN (0146 refuses that).
    ids.campus4 = await insert("INSERT INTO campuses (code, name, is_active) VALUES ('C4', 'Campus four', 0)");
    const org4 = await insert("INSERT INTO organizations (campus_id, code, name) VALUES (?, 'ORG4', 'Organization four')", [ids.campus4]);
    ids.oldMain4 = await insert("INSERT INTO departments (organization_id, code, name, is_active) VALUES (?, 'MAIN', 'Old main (inactive)', 0)", [org4]);
    const cat4 = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, 'MED', 'Medicines')", [ids.campus4]);
    const item4 = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, 'PCM', 'Paracetamol', ?, 'TAB')", [ids.campus4, cat4]);
    ids.b4 = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, 'B4', '2099-01-01', 2, 5, 0)", [ids.campus4, item4]);
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await conn.query(`DROP DATABASE IF EXISTS \`${scratch}\``);
    await conn.end();
  });

  it("0146 refuses a campus whose only MAIN department is inactive, then gives every campus that holds stock (inactive ones too) a Main store", async () => {
    await expect(apply("0146_stores_and_store_map.sql")).rejects.toThrow(
      /Migration 0146 refused: 1 campus that is active or holds stock has a department coded MAIN but not exactly one active one/,
    );
    expect(await hasColumn("departments", "is_stockable")).toBe(true); // nothing was changed
    expect(await hasTable("store_module_map")).toBe(false);

    // The clinic recodes the old inactive MAIN; 0146 then runs and creates an active Main store in the inactive campus 4.
    await conn.query("UPDATE departments SET code = 'OLDMAIN' WHERE id = ?", [ids.oldMain4]);
    await apply("0146_stores_and_store_map.sql");
    ids.main2 = Number((await row("SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.code = 'MAIN'", [ids.campus2])).id);
    const main4 = await rows("SELECT d.id, d.is_active, d.is_store FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.code = 'MAIN'", [ids.campus4]);
    expect(main4.map((d) => [Number(d.is_active), Number(d.is_store)])).toEqual([[1, 1]]);
    const map4 = await rows("SELECT module_code, department_id FROM store_module_map WHERE campus_id = ? ORDER BY module_code", [ids.campus4]);
    expect(map4.map((m) => [m.module_code, Number(m.department_id)])).toEqual([
      ["IP_MEDICINES", Number(main4[0].id)],
      ["PHARMACY", Number(main4[0].id)],
      ["PURCHASE", Number(main4[0].id)],
    ]);
  });

  it("refuses, before changing anything, when a campus holding stock has no Main store (Review Focus 2)", async () => {
    // An inactive campus with no organization: 0146 skipped it, so it has no MAIN, but it holds a batch.
    const campus3 = await insert("INSERT INTO campuses (code, name, is_active) VALUES ('C3', 'Campus three', 0)");
    const cat3 = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, 'MED', 'Medicines')", [campus3]);
    const item3 = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, 'PCM', 'Paracetamol', ?, 'TAB')", [campus3, cat3]);
    const b3 = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, 'B3', '2099-01-01', 2, 5, 1)", [campus3, item3]);

    await expect(apply("0147_unify_stock_by_department.sql")).rejects.toThrow(/Migration 0147 refused: 1 campus holding stock has no single Main store/);
    expect(await hasColumn("stock_ledger", "department_id")).toBe(false);
    expect(await hasColumn("pharmacy_sales", "department_id")).toBe(false);
    expect(await hasTable("department_stock_ledger")).toBe(true);
    expect(await hasTable("department_stock_ledger_old")).toBe(false);
    expect(await qty(ids.ward, ids.b1)).toBe(5);
    expect(await qty(ids.main1, ids.b1)).toBe(2);

    await conn.query("DELETE FROM stock_batches WHERE id = ?", [b3]);
    await conn.query("DELETE FROM items WHERE id = ?", [item3]);
    await conn.query("DELETE FROM item_categories WHERE id = ?", [cat3]);
    await conn.query("DELETE FROM campuses WHERE id = ?", [campus3]);
  });

  it("moves the central quantity to MAIN, keeps every department quantity, and folds the department ledger into stock_ledger", async () => {
    await apply("0147_unify_stock_by_department.sql");

    // department_stock: MAIN = old central 10 + its own 2; the ward keeps 5; a zero batch gets a MAIN row at 0; campus 2's MAIN gets its 4.
    expect(await qty(ids.main1, ids.b1)).toBe(12);
    expect(await qty(ids.ward, ids.b1)).toBe(5);
    expect(await qty(ids.main1, ids.b0)).toBe(0);
    expect(await qty(ids.main2, ids.b2)).toBe(4);
    // Total per batch = old central + old department quantities (Review Focus 3).
    expect(Number((await row("SELECT SUM(qty_on_hand) AS q FROM department_stock WHERE batch_id = ?", [ids.b1])).q)).toBe(10 + 5 + 2);
    // stock_batches.qty_on_hand stays in place, untouched (0149 drops it later).
    expect(Number((await row("SELECT qty_on_hand AS q FROM stock_batches WHERE id = ?", [ids.b1])).q)).toBe(10);

    // stock_ledger: every old central row is MAIN's; nothing is left without a department.
    expect(Number((await row("SELECT COUNT(*) AS n FROM stock_ledger WHERE department_id IS NULL")).n)).toBe(0);
    const central = await rows("SELECT DISTINCT department_id FROM stock_ledger WHERE batch_id = ? AND movement_type <> 'TRANSFER_IN'", [ids.b1]);
    expect(central.map((r) => Number(r.department_id))).toEqual([ids.main1]);
    expect(Number((await row("SELECT department_id FROM stock_ledger WHERE batch_id = ?", [ids.b2])).department_id)).toBe(ids.main2);

    // The department ledger rows are copied once each, as TRANSFER_IN / ADJUSTMENT with the same source, reason, time and user.
    const folded = await rows(
      "SELECT department_id, quantity, balance_after, source_id, reason, CAST(created_at AS CHAR) AS created_at, created_by FROM stock_ledger WHERE batch_id = ? AND movement_type = 'TRANSFER_IN' AND source_type = 'ADJUSTMENT' ORDER BY source_id",
      [ids.b1],
    );
    expect(folded.map((r) => [Number(r.department_id), Number(r.quantity), Number(r.balance_after), Number(r.source_id), r.reason, Number(r.created_by)])).toEqual([
      [ids.ward, 5, 5, ids.a1, "To ward", ids.user],
      [ids.main1, 2, 2, ids.a2, "To main", ids.user],
    ]);
    expect(folded.map((r) => r.created_at)).toEqual(["2026-01-02 10:00:00.000", "2026-01-03 10:00:00.000"]);
    expect(Number((await row("SELECT COUNT(*) AS n FROM stock_ledger")).n)).toBe(5 + 2);

    // Per department and batch, the ledger adds up to the quantity held, and no ledger pair is missing a stock row (Review Focus 3).
    const mismatches = await rows(
      `SELECT * FROM (
         SELECT ds.department_id, ds.batch_id, ds.qty_on_hand,
                (SELECT COALESCE(SUM(l.quantity), 0) FROM stock_ledger l WHERE l.department_id = ds.department_id AND l.batch_id = ds.batch_id) AS total
           FROM department_stock ds) AS x
        WHERE x.total <> x.qty_on_hand`,
    );
    expect(mismatches).toEqual([]);
    expect(Number((await row("SELECT COUNT(*) AS n FROM stock_ledger l WHERE NOT EXISTS (SELECT 1 FROM department_stock ds WHERE ds.department_id = l.department_id AND ds.batch_id = l.batch_id)")).n)).toBe(0);

    // The old department ledger is kept under its new name, with its rows.
    expect(await hasTable("department_stock_ledger")).toBe(false);
    expect(Number((await row("SELECT COUNT(*) AS n FROM department_stock_ledger_old")).n)).toBe(2);

    // Sales are MAIN's; the three department_id columns are NOT NULL with a foreign key to departments.
    expect(Number((await row("SELECT department_id FROM pharmacy_sales WHERE id = ?", [ids.sale])).department_id)).toBe(ids.main1);
    for (const table of ["stock_ledger", "pharmacy_sales", "ip_medicine_issues"]) {
      const column = await row("SELECT IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'department_id'", [table]);
      expect(column?.nullable).toBe("NO");
      const fk = await row(
        "SELECT REFERENCED_TABLE_NAME AS ref FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'department_id' AND REFERENCED_TABLE_NAME IS NOT NULL",
        [table],
      );
      expect(fk?.ref).toBe("departments");
    }

    // Every old ENUM value is kept and the new ones are added.
    const types = await rows("SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_ledger' AND COLUMN_NAME IN ('movement_type', 'source_type')");
    const typeOf = Object.fromEntries(types.map((t) => [t.name, t.type]));
    expect(typeOf.movement_type).toBe("enum('RECEIPT','ISSUE','ADJUST_IN','ADJUST_OUT','SALE','SALE_RETURN','IP_ISSUE','IP_RETURN','TRANSFER_IN','TRANSFER_OUT','PURCHASE_RETURN')");
    expect(typeOf.source_type).toBe("enum('PURCHASE_RECEIPT','ADJUSTMENT','PHARMACY_SALE','IP_MEDICINE','STOCK_TRANSFER','PURCHASE_RETURN')");
  });

  it("refuses a second run, so the central quantity is never added twice", async () => {
    await expect(apply("0147_unify_stock_by_department.sql")).rejects.toThrow(/Migration 0147 refused: it was already partly applied/);
    expect(await qty(ids.main1, ids.b1)).toBe(12);
    expect(Number((await row("SELECT COUNT(*) AS n FROM stock_ledger")).n)).toBe(7);
  });
});

// ---- rows written through the stock service (Task 4 API) on the shared test database ----

let seq = 0;
const short = (prefix) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, 10).toUpperCase();

// The campus's Main store (the shared test database is migrated while empty, so 0146 made none): the fixture finds or makes it, and maps the
// three modules to it as 0146 does.
const mainStore = (campus) => mainDepartmentId(campus);

// Another store of the campus; a pharmacy store when `pharmacy` is true (a pharmacy must be a store: chk_departments_pharmacy_store).
async function otherStore(campus, { pharmacy = false } = {}) {
  const org = await one("SELECT MIN(id) AS id FROM organizations WHERE campus_id = ? AND is_active = 1", [campus]);
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name, is_store, is_pharmacy) VALUES (?, ?, ?, 1, ?)", [
    org.id,
    unique("ST").slice(0, 28),
    unique(pharmacy ? "Pharmacy" : "Store"),
    pharmacy ? 1 : 0,
  ]);
  return Number(result.insertId);
}

async function newItem(campus) {
  const [category] = await db.execute("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("Cat")]);
  const name = unique("Medicine");
  const [item] = await db.execute("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M"), name, category.insertId]);
  return { id: Number(item.insertId), name };
}

const held = async (departmentId, batchId) => Number((await one("SELECT qty_on_hand AS q FROM department_stock WHERE department_id = ? AND batch_id = ?", [departmentId, batchId]))?.q ?? 0);

// Per (department, batch) of one batch: rows where the ledger does not add up to the quantity held, plus ledger pairs with no stock row.
async function ledgerMismatches(batchId) {
  const [rows] = await db.query(
    `SELECT * FROM (
       SELECT ds.department_id, ds.qty_on_hand,
              (SELECT COALESCE(SUM(l.quantity), 0) FROM stock_ledger l WHERE l.department_id = ds.department_id AND l.batch_id = ds.batch_id) AS total
         FROM department_stock ds
        WHERE ds.batch_id = ?) AS x
      WHERE x.total <> x.qty_on_hand`,
    [batchId],
  );
  const orphan = await one(
    "SELECT COUNT(*) AS n FROM stock_ledger l WHERE l.batch_id = ? AND NOT EXISTS (SELECT 1 FROM department_stock ds WHERE ds.department_id = l.department_id AND ds.batch_id = l.batch_id)",
    [batchId],
  );
  return { rows, orphans: Number(orphan.n) };
}

describe("stock written through the service is held per department (Review Focus 3)", () => {
  it("a receipt into MAIN, a transfer to another store and an adjustment there keep SUM(ledger) = quantity held per department and batch", async () => {
    const actor = await ipActor();
    const campus = await campusId();
    const mainId = await mainStore(campus);
    const [wardId, item] = await Promise.all([otherStore(campus), newItem(campus)]);

    const { batchId } = await withTransaction((conn) =>
      stockService.receiveBatch(conn, actor, {
        item,
        line: { batchNo: unique("BN").slice(0, 40), expiryDate: "2099-01-01", unitCost: "2.00", mrp: "5.00", gstRate: "0.00", quantity: 20 },
        receiptId: 0,
        departmentId: mainId,
      }),
    );
    expect(await held(mainId, batchId)).toBe(20);

    // ISSUE to another store = a transfer: OUT of MAIN (ISSUE) and IN to the store (TRANSFER_IN), same adjustment.
    const { adjustmentId } = await stockService.move(actor, { batchId, fromDepartmentId: mainId, kind: "ISSUE", quantity: "6", reason: "To the ward store", departmentId: wardId });
    expect(await held(mainId, batchId)).toBe(14);
    expect(await held(wardId, batchId)).toBe(6);
    const [pair] = await db.query("SELECT department_id, movement_type, quantity FROM stock_ledger WHERE batch_id = ? AND source_type = 'ADJUSTMENT' AND source_id = ? ORDER BY quantity", [batchId, adjustmentId]);
    expect(pair.map((r) => [Number(r.department_id), r.movement_type, Number(r.quantity)])).toEqual([
      [mainId, "ISSUE", -6],
      [wardId, "TRANSFER_IN", 6],
    ]);

    // An adjustment in the ward store touches only the ward; taking more than the ward holds is refused.
    await stockService.move(actor, { batchId, fromDepartmentId: wardId, kind: "DECREASE", quantity: "1", reason: "Broken strip" });
    await expect(stockService.move(actor, { batchId, fromDepartmentId: wardId, kind: "DECREASE", quantity: "9", reason: "Too many" })).rejects.toThrow(/Only 5/);
    expect(await held(wardId, batchId)).toBe(5);
    expect(await held(mainId, batchId)).toBe(14);

    expect(await ledgerMismatches(batchId)).toEqual({ rows: [], orphans: 0 });
  });
});

// ---- pharmacy sales draw from the pharmacy's own store (Review Focus 1 and 7) ----

// A batch of the item with no stock anywhere yet (the quantity is per store: stockInto puts it in a store with its ledger row).
async function newBatch(campus, itemId) {
  const [result] = await db.execute("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, '2099-01-01', '2.00', '5.00', '0.00')", [
    campus,
    itemId,
    unique("BN").slice(0, 40),
  ]);
  return Number(result.insertId);
}

// A pharmacy store holding `storeQty` of a fresh batch while MAIN holds `mainQty` of it, with the pharmacy module mapped to that store only.
async function pharmacySetup({ storeQty, mainQty }) {
  const actor = await ipActor();
  const campus = await campusId();
  const mainId = await mainStore(campus);
  const storeId = await otherStore(campus, { pharmacy: true });
  const item = await newItem(campus);
  const batchId = await newBatch(campus, item.id);
  await stockInto(mainId, batchId, mainQty);
  await stockInto(storeId, batchId, storeQty);
  await storeMapService.set(actor, { moduleCode: "PHARMACY", departmentIds: [storeId], defaultDepartmentId: storeId });
  return { actor, campus, mainId, storeId, batchId };
}

const counterSale = (actor, batchId, quantity) => pharmacyService.create(actor, { customerName: "Walk-in customer", customerMobile: "9876543210", lines: [{ batchId, quantity }] });
const ledgerCount = async (batchId, departmentId, movementType) =>
  Number((await one("SELECT COUNT(*) AS n FROM stock_ledger WHERE batch_id = ? AND department_id = ? AND movement_type = ?", [batchId, departmentId, movementType])).n);

describe("pharmacy sales are held per store", () => {
  // These tests point the pharmacy at their own store; put it back on MAIN (as 0146 seeds it) so no later test inherits the change.
  afterEach(async () => {
    const campus = await campusId();
    const mainId = await mainStore(campus);
    await db.execute("DELETE FROM store_module_map WHERE campus_id = ? AND module_code = 'PHARMACY'", [campus]);
    await db.execute("INSERT INTO store_module_map (campus_id, module_code, department_id, is_default) VALUES (?, 'PHARMACY', ?, 1)", [campus, mainId]);
  });

  it("a sale made in a pharmacy store takes stock from that store only and leaves MAIN untouched (Review Focus 1)", async () => {
    const { actor, mainId, storeId, batchId } = await pharmacySetup({ storeQty: 5, mainQty: 20 });

    const sale = await counterSale(actor, batchId, 2);
    expect(sale.totalAmount).toBe("10.00"); // 2 x MRP 5.00, GST 0

    expect(await held(storeId, batchId)).toBe(3);
    expect(await held(mainId, batchId)).toBe(20);
    const row = await one("SELECT department_id, sale_type, status FROM pharmacy_sales WHERE id = ?", [sale.id]);
    expect(Number(row.department_id)).toBe(storeId);
    expect(row.sale_type).toBe("COUNTER");
    const [ledger] = await db.query("SELECT department_id, quantity, balance_after FROM stock_ledger WHERE batch_id = ? AND movement_type = 'SALE' AND source_type = 'PHARMACY_SALE' AND source_id = ?", [
      batchId,
      sale.id,
    ]);
    expect(ledger.map((r) => [Number(r.department_id), Number(r.quantity), Number(r.balance_after)])).toEqual([[storeId, -2, 3]]);
    expect(await ledgerCount(batchId, mainId, "SALE")).toBe(0);
    expect(await ledgerMismatches(batchId)).toEqual({ rows: [], orphans: 0 });
  });

  it("two sales of the last unit in the same store at the same moment: exactly one succeeds, the store ends at 0 (Review Focus 7)", async () => {
    const { actor, mainId, storeId, batchId } = await pharmacySetup({ storeQty: 1, mainQty: 10 });

    const results = await Promise.allSettled([counterSale(actor, batchId, 1), counterSale(actor, batchId, 1)]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason.message).toMatch(/only 0/);

    expect(await held(storeId, batchId)).toBe(0);
    expect(await held(mainId, batchId)).toBe(10); // MAIN's stock is never used to cover the store
    expect(await ledgerCount(batchId, storeId, "SALE")).toBe(1);
    expect(Number((await one("SELECT COUNT(*) AS n FROM pharmacy_sales WHERE department_id = ?", [storeId])).n)).toBe(1);
    expect(await ledgerMismatches(batchId)).toEqual({ rows: [], orphans: 0 });
  });

  it("cancelling a sale puts the stock back into the sale's store, not the pharmacy's current store", async () => {
    const { actor, campus, mainId, storeId, batchId } = await pharmacySetup({ storeQty: 5, mainQty: 10 });
    const sale = await counterSale(actor, batchId, 2);
    expect(await held(storeId, batchId)).toBe(3);

    // The pharmacy now draws from another store.
    const laterStoreId = await otherStore(campus, { pharmacy: true });
    await storeMapService.set(actor, { moduleCode: "PHARMACY", departmentIds: [laterStoreId], defaultDepartmentId: laterStoreId });

    const cancelled = await pharmacyService.cancel(actor, sale.id, { reason: "Wrong medicine" });
    expect(cancelled.creditNoteNo).toBeTruthy();
    expect((await one("SELECT status FROM pharmacy_sales WHERE id = ?", [sale.id])).status).toBe("CANCELLED");

    expect(await held(storeId, batchId)).toBe(5);
    expect(await held(laterStoreId, batchId)).toBe(0);
    expect(await held(mainId, batchId)).toBe(10);
    const [returned] = await db.query("SELECT department_id, quantity, balance_after FROM stock_ledger WHERE batch_id = ? AND movement_type = 'SALE_RETURN' AND source_type = 'PHARMACY_SALE' AND source_id = ?", [
      batchId,
      sale.id,
    ]);
    expect(returned.map((r) => [Number(r.department_id), Number(r.quantity), Number(r.balance_after)])).toEqual([[storeId, 2, 5]]);
    expect(await ledgerMismatches(batchId)).toEqual({ rows: [], orphans: 0 });
  });
});
