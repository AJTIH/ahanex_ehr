import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

// Migration 0085: a payroll period (and its history) belongs to a department, not only to an organization.
// These tests read the schema (information_schema) and then prove the rules with real inserts.

let CAMPUS;
let ORG;
let USER;
let DEPT_A;
let DEPT_B;

// A month far from any real run; the tests delete the rows they create.
const MONTH = "2032-01";

async function newDepartment(prefix) {
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique(prefix).slice(0, 28), unique("Payroll dept")]);
  return Number(result.insertId);
}

async function insertPeriod(departmentId, month = MONTH, organizationId = ORG) {
  const [result] = await db.execute(
    "INSERT INTO payroll_periods (campus_id, organization_id, department_id, period_month, status, started_by) VALUES (?, ?, ?, ?, 'LOCKED', ?)",
    [CAMPUS, organizationId, departmentId, month, USER],
  );
  return Number(result.insertId);
}

async function columnOf(table, column) {
  const [[row]] = await db.query(
    "SELECT IS_NULLABLE AS isNullable, DATA_TYPE AS dataType, COLUMN_TYPE AS columnType FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
    [table, column],
  );
  return row ?? null;
}

async function foreignKeys(table, column) {
  const [rows] = await db.query(
    "SELECT CONSTRAINT_NAME AS name, REFERENCED_TABLE_NAME AS referencedTable, REFERENCED_COLUMN_NAME AS referencedColumn FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL",
    [table, column],
  );
  return rows;
}

// { indexName: { unique: boolean, columns: [column names in key order] } }
async function indexesOf(table) {
  const [rows] = await db.query(
    "SELECT INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique, COLUMN_NAME AS columnName FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX",
    [table],
  );
  const indexes = {};
  for (const row of rows) {
    indexes[row.indexName] ??= { unique: Number(row.nonUnique) === 0, columns: [] };
    indexes[row.indexName].columns.push(row.columnName);
  }
  return indexes;
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[org]] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  ORG = Number(org.id);
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = Number(user.id);
  DEPT_A = await newDepartment("PDA");
  DEPT_B = await newDepartment("PDB");
});

afterAll(async () => {
  try {
    // Children first: the periods and the history point at the two departments made above.
    await db.query("DELETE FROM payroll_period_events WHERE department_id IN (?, ?)", [DEPT_A, DEPT_B]);
    await db.query("DELETE FROM payroll_periods WHERE department_id IN (?, ?)", [DEPT_A, DEPT_B]);
    await db.query("DELETE FROM departments WHERE id IN (?, ?)", [DEPT_A, DEPT_B]);
  } finally {
    await closePool();
  }
});

describe("payroll by department: schema (migration 0085)", () => {
  it("payroll_periods has a NOT NULL department_id with a foreign key", async () => {
    expect(await columnOf("payroll_periods", "department_id")).toMatchObject({ isNullable: "NO", dataType: "bigint", columnType: expect.stringContaining("unsigned") }); // MySQL before 8.0.19 says "bigint(20) unsigned"

    const keys = await foreignKeys("payroll_periods", "department_id");
    expect(keys).toEqual([{ name: "fk_payroll_periods_departments", referencedTable: "departments", referencedColumn: "id" }]);

    // The key is enforced, not just declared: a department that does not exist is refused.
    await expect(insertPeriod(999_999_999_999, "2032-02")).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("the unique key is department and month, so two departments of one organization can both lock the same month", async () => {
    const indexes = await indexesOf("payroll_periods");
    expect(indexes.uk_payroll_periods_dept_month).toEqual({ unique: true, columns: ["department_id", "period_month"] });
    expect(indexes.idx_payroll_periods_org_month).toEqual({ unique: false, columns: ["organization_id", "period_month"] });
    expect(indexes.uk_payroll_periods_org_month).toBeUndefined(); // the old organization-and-month key is gone

    const first = await insertPeriod(DEPT_A, "2032-03");
    const second = await insertPeriod(DEPT_B, "2032-03"); // same organization, same month, another department
    expect(first).not.toBe(second);
    const [rows] = await db.query("SELECT department_id AS departmentId FROM payroll_periods WHERE organization_id = ? AND period_month = '2032-03' ORDER BY id", [ORG]);
    expect(rows.map((row) => Number(row.departmentId))).toEqual([DEPT_A, DEPT_B]);
  });

  it("a second row for the same department and month is refused with ER_DUP_ENTRY", async () => {
    await insertPeriod(DEPT_A, "2032-04");
    await expect(insertPeriod(DEPT_A, "2032-04")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insertPeriod(DEPT_A, "2032-05"); // another month of the same department is fine
  });

  it("payroll_period_events has a NOT NULL department_id", async () => {
    expect(await columnOf("payroll_period_events", "department_id")).toMatchObject({ isNullable: "NO", dataType: "bigint", columnType: expect.stringContaining("unsigned") }); // MySQL before 8.0.19 says "bigint(20) unsigned"

    const keys = await foreignKeys("payroll_period_events", "department_id");
    expect(keys).toEqual([{ name: "fk_payroll_period_events_departments", referencedTable: "departments", referencedColumn: "id" }]);

    const indexes = await indexesOf("payroll_period_events");
    expect(indexes.idx_payroll_period_events_dept).toEqual({ unique: false, columns: ["department_id", "period_month", "id"] });

    const insertEvent = (departmentId) =>
      db.execute(
        "INSERT INTO payroll_period_events (period_id, campus_id, organization_id, department_id, period_month, event, actor_id, reason) VALUES (NULL, ?, ?, ?, '2032-06', 'STARTED', ?, 'Schema test')",
        [CAMPUS, ORG, departmentId, USER],
      );
    await insertEvent(DEPT_A);
    await expect(insertEvent(null)).rejects.toMatchObject({ code: "ER_BAD_NULL_ERROR" });
    await expect(insertEvent(999_999_999_999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});
