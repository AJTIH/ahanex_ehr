// Migrations 0150 and 0151 and the permission catalogue list the same Purchase rights (plan-purchase-slice2-purchase and plan-purchase-slice3-return-transfer,
// Task 1): the migration grants them on a live database, the seed (which reads the catalogue) on a fresh one, so the two lists must never drift apart.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES, splitPermissionCode } from "@/constants/permission-catalogue";

const sql = fs.readFileSync(path.resolve("database/migrations/0150_purchase_orders_and_goods_receipts.sql"), "utf8");
const sql0151 = fs.readFileSync(path.resolve("database/migrations/0151_purchase_returns_and_stock_transfers.sql"), "utf8");

// The rows of a migration's "INSERT IGNORE INTO permissions (code, module, description) VALUES ...;" statement.
function migrationRows(text = sql) {
  const block = text.match(/INSERT IGNORE INTO permissions \(code, module, description\) VALUES([\s\S]*?);/);
  if (!block) throw new Error("the migration has no INSERT INTO permissions statement");
  return [...block[1].matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g)].map(([, code, module, description]) => ({ code, module, description }));
}

const EXPECTED = [
  "PUR.ACCESS",
  "PUR.PO.ACCESS",
  "PUR.PO.VIEW",
  "PUR.PO.ADD",
  "PUR.PO.EDIT",
  "PUR.PO.CANCEL.ADD",
  "PUR.PO.CLOSE.ADD",
  "PUR.PO.PRINT",
  "PUR.REORDER.ACCESS",
  "PUR.REORDER.ADD",
  "PUR.GRN.ACCESS",
  "PUR.GRN.VIEW",
  "PUR.GRN.ADD",
  "PUR.GRN.PRINT",
];

const EXPECTED_0151 = [
  "PUR.RETURN.ACCESS",
  "PUR.RETURN.VIEW",
  "PUR.RETURN.ADD",
  "PUR.RETURN.PRINT",
  "PUR.TRANSFER.ACCESS",
  "PUR.TRANSFER.VIEW",
  "PUR.TRANSFER.ADD",
  "PUR.TRANSFER.PRINT",
];

describe("Purchase rights: migration 0150 and the permission catalogue", () => {
  const rows = migrationRows();
  const catalogue = PERMISSIONS.filter((p) => p.code.startsWith("PUR.") && !EXPECTED_0151.includes(p.code));

  it("the migration inserts exactly the Purchase rights of the plan", () => {
    expect(rows.map((r) => r.code).sort()).toEqual([...EXPECTED].sort());
  });

  it("every code in the migration is in the catalogue, with the same module and description", () => {
    for (const row of rows) {
      const entry = PERMISSIONS.find((p) => p.code === row.code);
      expect(entry, row.code).toBeTruthy();
      expect(entry.module, row.code).toBe(row.module);
      expect(entry.description, row.code).toBe(row.description);
    }
  });

  it("every PUR code in the catalogue (other than those of 0151) is in the migration", () => {
    const inMigration = new Set(rows.map((r) => r.code));
    for (const entry of catalogue) expect(inMigration.has(entry.code), entry.code).toBe(true);
    expect(catalogue).toHaveLength(rows.length);
  });

  it("PUR.ACCESS is a module gate; the other rights belong to the PUR module", () => {
    for (const entry of PERMISSIONS.filter((p) => p.code.startsWith("PUR."))) expect(entry.module, entry.code).toBe(entry.code === "PUR.ACCESS" ? "MODULE" : "PUR");
  });

  it("the administrators' grant names the same codes as the permissions insert", () => {
    const grant = sql.match(/JOIN permissions p ON p\.code IN \(([\s\S]*?)\)\s*WHERE r\.code IN \('SUPER_ADMIN', 'ADMIN'\)/);
    expect(grant).toBeTruthy();
    const granted = [...grant[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(granted).toEqual([...EXPECTED].sort());
  });

  it("copies each INV.RECEIPT right to the matching PUR.GRN right and gives its holders PUR.ACCESS", () => {
    expect(sql).toMatch(/WHEN 'INV\.RECEIPT\.ACCESS' THEN 'PUR\.GRN\.ACCESS'/);
    expect(sql).toMatch(/WHEN 'INV\.RECEIPT\.VIEW'\s+THEN 'PUR\.GRN\.VIEW'/);
    expect(sql).toMatch(/WHEN 'INV\.RECEIPT\.ADD'\s+THEN 'PUR\.GRN\.ADD'/);
    expect(sql).toMatch(/JOIN permissions np ON np\.code = 'PUR\.ACCESS'/);
  });

  it("every Purchase right has a menu in the role editor", () => {
    const menus = new Set(PERMISSION_MODULES.flatMap((m) => m.menus.map((x) => x.code)));
    for (const code of [...EXPECTED, ...EXPECTED_0151]) expect(menus.has(splitPermissionCode(code).menu), code).toBe(true);
  });
});

describe("Purchase return and transfer rights: migration 0151 and the permission catalogue", () => {
  const rows = migrationRows(sql0151);

  it("the migration inserts exactly the eight return and transfer rights", () => {
    expect(rows.map((r) => r.code).sort()).toEqual([...EXPECTED_0151].sort());
  });

  it("every code is in the catalogue with the same module and description", () => {
    for (const row of rows) {
      const entry = PERMISSIONS.find((p) => p.code === row.code);
      expect(entry, row.code).toBeTruthy();
      expect(entry.module, row.code).toBe(row.module);
      expect(entry.description, row.code).toBe(row.description);
    }
  });

  it("only the administrators are granted them, with the same codes as the insert", () => {
    const grant = sql0151.match(/JOIN permissions p ON p\.code IN \(([\s\S]*?)\)\s*WHERE r\.code IN \('SUPER_ADMIN', 'ADMIN'\)/);
    expect(grant).toBeTruthy();
    const granted = [...grant[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(granted).toEqual([...EXPECTED_0151].sort());
    expect(sql0151).not.toMatch(/PUR\.GRN/); // roles holding the receipt rights are not given them
  });
});
