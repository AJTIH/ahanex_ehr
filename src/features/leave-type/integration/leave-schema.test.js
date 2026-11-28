import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, roleId, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let shiftCounter = 0;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const leaveType = (code) => one("SELECT * FROM leave_types WHERE campus_id = ? AND code = ?", [CAMPUS, code]);
const entitlementCount = async (code) => {
  const [[row]] = await db.query(
    "SELECT COUNT(*) AS n FROM leave_entitlements e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE lt.campus_id = ? AND lt.code = ?",
    [CAMPUS, code],
  );
  return Number(row.n);
};

// Migration 0052 (and the matching database/seeds/leave-masters.js) against a real MySQL.
describe("migration 0052 — leave and attendance masters", () => {
  it("creates the five tables", async () => {
    const [rows] = await db.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('leave_types','leave_entitlements','shifts','department_shifts','holidays')",
    );
    expect(rows.map((r) => r.name).sort()).toEqual(["department_shifts", "holidays", "leave_entitlements", "leave_types", "shifts"]);
  });

  it("seeds the 14 leave types for the campus", async () => {
    const [rows] = await db.query("SELECT code FROM leave_types WHERE campus_id = ? AND code IN ('CL','AL','SL','LWP','ML','CNFL','WO','NFH','NO','OHP','SLP','SLW','ESI','CO')", [CAMPUS]);
    expect(rows).toHaveLength(14);
  });

  it("seeds the entitlement rows: CL x5, AL x3, SL x1, LWP x5, ML x2, CNFL x2", async () => {
    expect(await entitlementCount("CL")).toBe(5);
    expect(await entitlementCount("AL")).toBe(3);
    expect(await entitlementCount("SL")).toBe(1);
    expect(await entitlementCount("LWP")).toBe(5);
    expect(await entitlementCount("ML")).toBe(2);
    expect(await entitlementCount("CNFL")).toBe(2);
  });

  it("restricts maternity to females and conference to doctors", async () => {
    expect((await leaveType("ML")).gender_restriction).toBe("FEMALE");
    expect(Number((await leaveType("CNFL")).doctors_only)).toBe(1);
    expect((await leaveType("CL")).gender_restriction).toBe("ANY");
  });

  it("seeds the annual-leave and maternity rules from the policy", async () => {
    const [al] = await db.query(
      "SELECT e.days_per_year, e.min_service_months, e.max_balance, e.credit_mode, ec.stage FROM leave_entitlements e JOIN leave_types lt ON lt.id = e.leave_type_id JOIN employment_categories ec ON ec.id = e.employment_category_id WHERE lt.campus_id = ? AND lt.code = 'AL'",
      [CAMPUS],
    );
    expect(al.map((r) => r.stage).sort()).toEqual(["CONTRACT", "PERMANENT", "POST_RETIREMENT"]);
    const permanent = al.find((r) => r.stage === "PERMANENT");
    expect(Number(permanent.days_per_year)).toBe(12);
    expect(Number(permanent.min_service_months)).toBe(12);
    expect(Number(permanent.max_balance)).toBe(24);
    expect(Number(al.find((r) => r.stage === "POST_RETIREMENT").days_per_year)).toBe(0);
    const [ml] = await db.query("SELECT e.days_per_year, e.credit_mode FROM leave_entitlements e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE lt.campus_id = ? AND lt.code = 'ML'", [CAMPUS]);
    for (const row of ml) expect(row).toMatchObject({ credit_mode: "PER_OCCASION" });
    expect(ml.map((r) => Number(r.days_per_year))).toEqual([180, 180]);
  });

  it("refuses a second entitlement for the same leave type and category", async () => {
    const [[row]] = await db.query(
      "SELECT e.leave_type_id, e.employment_category_id FROM leave_entitlements e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE lt.campus_id = ? AND lt.code = 'CL' LIMIT 1",
      [CAMPUS],
    );
    await expect(
      db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year) VALUES (?, ?, 1)", [row.leave_type_id, row.employment_category_id]),
    ).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses a negative number of days and a negative cap", async () => {
    const lt = await leaveType("SLP");
    const [[cat]] = await db.query("SELECT id FROM employment_categories WHERE campus_id = ? LIMIT 1", [CAMPUS]);
    await expect(db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year) VALUES (?, ?, -1)", [lt.id, cat.id])).rejects.toBeTruthy();
    await expect(db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, max_balance) VALUES (?, ?, 1, -1)", [lt.id, cat.id])).rejects.toBeTruthy();
  });

  it("refuses a WORK shift without times and accepts one with times or a weekly off without", async () => {
    // Shift codes are 20 characters at most: a short time stamp plus a counter that is never cut off.
    const shiftCode = () => `S${(Date.now() % 1_000_000).toString(36)}${++shiftCounter}`.toUpperCase();
    const insert = (kind, start, end) => db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)", [CAMPUS, shiftCode(), unique("Shift"), kind, start, end]);
    await expect(insert("WORK", null, null)).rejects.toBeTruthy();
    await expect(insert("WORK", "08:00:00", null)).rejects.toBeTruthy();
    await expect(insert("WORK", "08:00:00", "16:00:00")).resolves.toBeTruthy();
    await expect(insert("WEEKLY_OFF", null, null)).resolves.toBeTruthy();
  });

  it("refuses a duplicate holiday (campus, date, name)", async () => {
    const name = unique("Holiday");
    const insert = () => db.execute("INSERT INTO holidays (campus_id, holiday_date, name) VALUES (?, '2031-01-26', ?)", [CAMPUS, name]);
    await insert();
    await expect(insert()).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("has the 14 attendance and leave settings with the policy defaults", async () => {
    const [rows] = await db.query("SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE 'hr.%'");
    const byKey = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
    expect(byKey).toMatchObject({
      "hr.grace_month_minutes": "90",
      "hr.grace_day_max_minutes": "30",
      "hr.one_hour_per_year": "6",
      "hr.one_hour_per_month": "1",
      "hr.regularize_level1_max": "3",
      "hr.regularize_level2_max": "6",
      "hr.attendance_lock_day": "1",
      "hr.attendance_lock_time": "18:00",
      "hr.leave_max_consecutive_days": "5",
      "hr.leave_director_above_days": "4",
      "hr.leave_window_days": "30",
      "hr.leave_window_max_days": "4",
      "hr.comp_off_within_days": "60",
      "hr.hod_approval_days": "3",
    });
  });

  it("creates the 12 rights, held by ADMIN and SUPER_ADMIN and not by VIEWER", async () => {
    const like = "(p.code LIKE 'HR.LEAVETYPE.%' OR p.code LIKE 'HR.SHIFT.%' OR p.code LIKE 'HR.HOLIDAY.%')";
    const [[all]] = await db.query(`SELECT COUNT(*) AS n FROM permissions p WHERE ${like}`);
    expect(Number(all.n)).toBe(12);
    for (const code of ["ADMIN", "SUPER_ADMIN"]) {
      const [[held]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND ${like}`, [await roleId(code)]);
      expect(Number(held.n), code).toBe(12);
    }
    const [[viewer]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND ${like}`, [await roleId("VIEWER")]);
    expect(Number(viewer.n)).toBe(0);
  });
});
