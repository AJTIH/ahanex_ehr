import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let ORG_A;
let ORG_B;

beforeAll(async () => {
  CAMPUS = await campusId();
  const [orgs] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]);
  [ORG_A, ORG_B] = orgs.map((o) => Number(o.id));
});
afterAll(async () => {
  await db.execute("DELETE FROM attendance_rules WHERE campus_id = ? AND code LIKE 'T\\_%'", [CAMPUS]);
  await closePool();
});

const insertRule = (patch = {}) => {
  const row = { code: unique("T").slice(0, 20).replace(/^T/, "T_"), organizationId: null, active: 1, graceDay: 30, graceMonth: 90, tolerance: 0, doubleTap: 5, before: 120, after: 240, regularize: 2, ...patch };
  return db.execute(
    `INSERT INTO attendance_rules (campus_id, code, name, organization_id, is_active, late_grace_day_minutes, late_grace_month_minutes, early_tolerance_minutes,
       double_tap_minutes, window_before_minutes, window_after_minutes, regularize_within_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [CAMPUS, row.code, "Test rule", row.organizationId, row.active, row.graceDay, row.graceMonth, row.tolerance, row.doubleTap, row.before, row.after, row.regularize],
  );
};

// Migration 0076 against a real MySQL.
describe("migration 0076 - attendance rules", () => {
  it("seeds one active Default per campus, for every organization, with the policy values (or the old settings values)", async () => {
    const [rows] = await db.execute("SELECT * FROM attendance_rules WHERE campus_id = ? AND code = 'DEFAULT'", [CAMPUS]);
    expect(rows).toHaveLength(1);
    const d = rows[0];
    expect(d.organization_id).toBeNull();
    expect(Number(d.is_active)).toBe(1);
    expect(d).toMatchObject({ late_penalty: "HALF_DAY", early_penalty: "HALF_DAY", missed_punch_treatment: "UNAUTHORIZED_ABSENCE" });
    expect([Number(d.early_tolerance_minutes), Number(d.regularize_within_days), Number(d.double_tap_minutes), Number(d.window_before_minutes), Number(d.window_after_minutes)]).toEqual([0, 2, 5, 120, 240]);
    expect(Number(d.late_grace_day_minutes)).toBeLessThanOrEqual(Number(d.late_grace_month_minutes));
  });

  it("refuses a second ACTIVE rule for the same organization and a second active default, but allows an inactive duplicate", async () => {
    await insertRule({ organizationId: ORG_A });
    await expect(insertRule({ organizationId: ORG_A })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertRule({ organizationId: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" }); // the seeded Default is active
    await expect(insertRule({ organizationId: ORG_A, active: 0 })).resolves.toBeTruthy();
    if (ORG_B) await expect(insertRule({ organizationId: ORG_B })).resolves.toBeTruthy();
  });

  it("switching a rule off frees its organization for another active rule", async () => {
    const org = ORG_B ?? ORG_A;
    await db.execute("UPDATE attendance_rules SET is_active = 0 WHERE campus_id = ? AND organization_id = ? AND code LIKE 'T\\_%'", [CAMPUS, org]);
    await expect(insertRule({ organizationId: org })).resolves.toBeTruthy();
  });

  it("keeps one code per campus", async () => {
    await expect(db.execute("INSERT INTO attendance_rules (campus_id, code, name) VALUES (?, 'DEFAULT', 'Again')", [CAMPUS])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it.each([
    ["the daily grace above 240", { graceDay: 241, graceMonth: 2400 }],
    ["the monthly grace above 2400", { graceMonth: 2401 }],
    ["a daily grace above the monthly grace", { graceDay: 100, graceMonth: 90 }],
    ["an early tolerance above 240", { tolerance: 241 }],
    ["a double-tap gap above 30", { doubleTap: 31 }],
    ["a look-back window above 720", { before: 721 }],
    ["a look-ahead window above 720", { after: 721 }],
    ["a regularise period above 31 days", { regularize: 32 }],
  ])("refuses %s", async (_label, patch) => {
    await expect(insertRule({ organizationId: null, active: 0, ...patch })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });

  it("accepts the extremes: grace 0, day equal to month, the maximum of every number", async () => {
    await expect(insertRule({ active: 0, graceDay: 0, graceMonth: 0, tolerance: 0, doubleTap: 0, before: 0, after: 0, regularize: 0 })).resolves.toBeTruthy();
    await expect(insertRule({ active: 0, graceDay: 240, graceMonth: 240 })).resolves.toBeTruthy();
    await expect(insertRule({ active: 0, graceDay: 240, graceMonth: 2400, tolerance: 240, doubleTap: 30, before: 720, after: 720, regularize: 31 })).resolves.toBeTruthy();
  });

  it("creates the four rights for the administrators and the HR manager", async () => {
    const grants = async (role) => {
      const [rows] = await db.execute(
        "SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ? AND p.code LIKE 'HR.ATTENDRULE.%' ORDER BY p.code",
        [role],
      );
      return rows.map((r) => r.code);
    };
    const all = ["HR.ATTENDRULE.ACCESS", "HR.ATTENDRULE.ADD", "HR.ATTENDRULE.EDIT", "HR.ATTENDRULE.VIEW"];
    for (const role of ["SUPER_ADMIN", "ADMIN", "HR_MANAGER"]) expect(await grants(role), role).toEqual(all);
    expect((await one("SELECT COUNT(*) AS n FROM permissions WHERE code LIKE 'HR.ATTENDRULE.%'")).n).toBe(4);
  });
});
