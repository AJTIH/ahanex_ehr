import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, roleId, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let EMPLOYMENT;
let CL;
let counter = 0;
const next = () => 8_500_000_000 + Math.floor(Math.random() * 1_000_000) * 100 + ++counter;

beforeAll(async () => {
  CAMPUS = await campusId();
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  const [m] = await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2026-01-01')", [CAMPUS, p.insertId, next()]);
  EMPLOYMENT = Number(m.insertId);
  CL = Number((await one("SELECT id FROM leave_types WHERE campus_id = ? AND code = 'CL'", [CAMPUS])).id);
});
afterAll(closePool);

const insert = ({ kind, days = 1, key = null, note = null, leaveTypeId = CL }) =>
  db.execute(
    "INSERT INTO leave_balance_entries (campus_id, employment_id, leave_type_id, entry_kind, days, effective_on, credit_key, note) VALUES (?, ?, ?, ?, ?, '2027-01-01', ?, ?)",
    [CAMPUS, EMPLOYMENT, leaveTypeId, kind, days, key, note],
  );

// Migration 0073 against a real MySQL.
describe("migration 0073 - leave balance ledger", () => {
  it("refuses a second CREDIT with the same employment, leave type and credit key", async () => {
    const key = unique("K").slice(0, 40);
    await insert({ kind: "CREDIT", key });
    await expect(insert({ kind: "CREDIT", key })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("accepts two ADJUSTMENT rows with no credit key (NULL keys never collide)", async () => {
    await expect(insert({ kind: "ADJUSTMENT", days: 1, note: "first" })).resolves.toBeTruthy();
    await expect(insert({ kind: "ADJUSTMENT", days: -1, note: "second" })).resolves.toBeTruthy();
  });

  it("refuses a row of zero days", async () => {
    await expect(insert({ kind: "CREDIT", days: 0, key: unique("Z").slice(0, 40) })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });

  it("refuses an OPENING or ADJUSTMENT row without a note, and accepts one with a note", async () => {
    await expect(insert({ kind: "OPENING", note: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert({ kind: "ADJUSTMENT", note: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert({ kind: "OPENING", note: "Opening balance", key: unique("O").slice(0, 40) })).resolves.toBeTruthy();
  });

  it("has no updated_at column (the ledger is append-only)", async () => {
    const [rows] = await db.query("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'leave_balance_entries'");
    expect(rows.map((r) => r.name)).not.toContain("updated_at");
  });

  it("sets year_basis to SERVICE_YEAR for annual leave and COMMON_DATE for casual leave", async () => {
    const basis = async (code) => (await one("SELECT year_basis FROM leave_types WHERE campus_id = ? AND code = ?", [CAMPUS, code])).year_basis;
    expect(await basis("AL")).toBe("SERVICE_YEAR");
    expect(await basis("CL")).toBe("COMMON_DATE");
  });

  it("seeds the five policy settings with the spec defaults", async () => {
    const [rows] = await db.query("SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE 'hr.leave_%'");
    const byKey = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
    expect(byKey).toMatchObject({
      "hr.leave_accrual_start_date": "2027-01-01",
      "hr.leave_common_year_end": "12-31",
      "hr.leave_category_change_year": "RESTART",
      "hr.leave_category_change_balance": "HR_DECIDES",
      "hr.leave_first_credit": "JOINING_DAY",
    });
  });

  it("creates the four HR.LEAVE rights, held by ADMIN and SUPER_ADMIN and not by VIEWER", async () => {
    const codes = ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "HR.LEAVE.PROCESS", "HR.LEAVE.ADJUST"];
    const [[all]] = await db.query("SELECT COUNT(*) AS n FROM permissions WHERE code IN (?)", [codes]);
    expect(Number(all.n)).toBe(4);
    const held = async (role) => {
      const [[row]] = await db.query("SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.code IN (?)", [await roleId(role), codes]);
      return Number(row.n);
    };
    expect(await held("ADMIN")).toBe(4);
    expect(await held("SUPER_ADMIN")).toBe(4);
    expect(await held("VIEWER")).toBe(0);
  });
});
