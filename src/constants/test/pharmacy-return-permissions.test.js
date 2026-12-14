// Migration 0152 and the permission catalogue list the same Pharmacy sale return rights (plan-pharmacy-slice4-module-and-sale-return, Task 1):
// the migration grants them on a live database, the seed (which reads the catalogue) on a fresh one, so the two lists must never drift apart.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MODULES, splitPermissionCode } from "@/constants/permission-catalogue";
import { NUMBERING_SERIES } from "@/features/numbering-series/constants/numbering-series";
import { DEFAULT_PREFIXES } from "../../../database/seeds/numbering-prefixes.js";

const sql = fs.readFileSync(path.resolve("database/migrations/0152_pharmacy_sale_returns.sql"), "utf8");

const EXPECTED = ["PHARM.RETURN.ACCESS", "PHARM.RETURN.VIEW", "PHARM.RETURN.ADD", "PHARM.RETURN.PRINT"];

function migrationRows() {
  const block = sql.match(/INSERT IGNORE INTO permissions \(code, module, description\) VALUES([\s\S]*?);/);
  if (!block) throw new Error("the migration has no INSERT INTO permissions statement");
  return [...block[1].matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g)].map(([, code, module, description]) => ({ code, module, description }));
}

describe("Pharmacy sale return rights: migration 0152 and the permission catalogue", () => {
  const rows = migrationRows();

  it("the migration inserts exactly the four return rights", () => {
    expect(rows.map((r) => r.code).sort()).toEqual([...EXPECTED].sort());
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
    const grant = sql.match(/JOIN permissions p ON p\.code IN \(([\s\S]*?)\)\s*WHERE r\.code IN \('SUPER_ADMIN', 'ADMIN'\)/);
    expect(grant).toBeTruthy();
    expect([...grant[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual([...EXPECTED].sort());
  });

  it("gives PHARM.ACCESS to every role holding another PHARM right", () => {
    expect(sql).toMatch(/JOIN permissions np ON np\.code = 'PHARM\.ACCESS'/);
    expect(sql).toMatch(/op\.code LIKE 'PHARM\.%'/);
  });

  it("the migration and the catalogue say the same for the two descriptions it changes", () => {
    for (const code of ["PHARM.ACCESS", "PHARM.REFUND.ADD"]) {
      const update = sql.match(new RegExp(`UPDATE permissions SET description = '([^']+)' WHERE code = '${code.replace(/\./g, "\\.")}'`));
      expect(update, code).toBeTruthy();
      expect(PERMISSIONS.find((p) => p.code === code).description, code).toBe(update[1]);
    }
  });

  it("every return right has the PHARM.RETURN menu in the role editor", () => {
    const menus = new Set(PERMISSION_MODULES.flatMap((m) => m.menus.map((x) => x.code)));
    for (const code of EXPECTED) expect(menus.has(splitPermissionCode(code).menu), code).toBe(true);
  });
});

describe("SALE_CREDIT_NOTE number series", () => {
  it("is a live series with prefix CN, seeded with the same prefix", () => {
    expect(NUMBERING_SERIES.SALE_CREDIT_NOTE).toMatchObject({ documentType: "SALE_CREDIT_NOTE", defaultPrefix: "CN", live: true });
    expect(DEFAULT_PREFIXES).toContainEqual(["SALE_CREDIT_NOTE", "CN"]);
  });

  it("leaves the shared REFUND series (RF) as it was", () => {
    expect(NUMBERING_SERIES.REFUND.defaultPrefix).toBe("RF");
  });
});
