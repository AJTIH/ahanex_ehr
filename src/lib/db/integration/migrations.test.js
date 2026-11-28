import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { connect } from "../../../../test-support/test-database.js";

afterAll(closePool);

const MASTER_TABLES = ["organizations", "campuses", "departments", "designations", "roles"];
const MIGRATIONS_DIR = path.resolve("database/migrations");

async function column(table, name) {
  return one(
    `SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, name],
  );
}

describe("schema after every migration (the test database)", () => {
  it.each(MASTER_TABLES)("%s has is_active TINYINT(1) NOT NULL DEFAULT 1 and no status column", async (table) => {
    expect(await column(table, "is_active")).toEqual({ type: "tinyint(1)", nullable: "NO", def: "1" });
    expect(await column(table, "status")).toBeNull();
  });

  it("users keep their lifecycle status (ACTIVE / LOCKED / DISABLED)", async () => {
    expect((await column("users", "status")).type).toBe("enum('ACTIVE','LOCKED','DISABLED')");
  });

  it("the seed's rows are active", async () => {
    expect(await one("SELECT is_active FROM campuses WHERE code = 'TMC'")).toEqual({ is_active: 1 });
    expect(Number((await one("SELECT COUNT(*) AS n FROM roles WHERE is_active = 0")).n)).toBe(0);
  });
});

// 0006/0007 convert existing data: an INACTIVE row must come out with is_active = 0, an ACTIVE one
// with 1. Proven on a scratch database stopped at 0005, the state of every database before this change.
describe("0006 / 0007 backfill an existing database", () => {
  const SCRATCH = "chams_backfill_test";

  afterAll(async () => {
    const conn = await connect();
    await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await conn.end();
  });

  it("carries ACTIVE → 1 and INACTIVE → 0 across, then drops status", async () => {
    const conn = await connect();
    try {
      await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
      await conn.query(`CREATE DATABASE \`${SCRATCH}\``);
      await conn.query(`USE \`${SCRATCH}\``);
      const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
      const before = files.filter((f) => f < "0006");
      const after = files.filter((f) => f >= "0006" && f < "0008");
      expect(after).toEqual(["0006_add_master_is_active.sql", "0007_drop_master_status.sql"]);

      for (const file of before) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));

      await conn.query(`
        INSERT INTO organizations (code, name, status) VALUES ('ORG_ON', 'On', 'ACTIVE'), ('ORG_OFF', 'Off', 'INACTIVE');
        INSERT INTO campuses (organization_id, code, name, status)
          SELECT id, 'C_ON', 'On', 'ACTIVE' FROM organizations WHERE code = 'ORG_ON'
          UNION ALL SELECT id, 'C_OFF', 'Off', 'INACTIVE' FROM organizations WHERE code = 'ORG_ON';
        INSERT INTO departments (campus_id, code, name, status)
          SELECT id, 'D_OFF', 'Off', 'INACTIVE' FROM campuses WHERE code = 'C_ON';
        INSERT INTO designations (organization_id, code, name, status)
          SELECT id, 'G_OFF', 'Off', 'INACTIVE' FROM organizations WHERE code = 'ORG_ON';
        INSERT INTO roles (code, name, status) VALUES ('R_ON', 'On', 'ACTIVE'), ('R_OFF', 'Off', 'INACTIVE');
      `);

      for (const file of after) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));

      const [rows] = await conn.query(`
        SELECT code, is_active FROM organizations
        UNION ALL SELECT code, is_active FROM campuses
        UNION ALL SELECT code, is_active FROM departments
        UNION ALL SELECT code, is_active FROM designations
        UNION ALL SELECT code, is_active FROM roles ORDER BY code`);
      expect(Object.fromEntries(rows.map((r) => [r.code, r.is_active]))).toEqual({
        C_OFF: 0, C_ON: 1, D_OFF: 0, G_OFF: 0, ORG_OFF: 0, ORG_ON: 1, R_OFF: 0, R_ON: 1,
      });

      const [statusColumns] = await conn.query(
        `SELECT TABLE_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'status' ORDER BY TABLE_NAME`,
        [SCRATCH],
      );
      expect(statusColumns.map((r) => r.TABLE_NAME)).toEqual(["users"]);
    } finally {
      await conn.end();
    }
  });
});
