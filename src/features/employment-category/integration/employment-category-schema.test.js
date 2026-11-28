import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, roleId, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const insert = (name, stage, term, max = null) =>
  db.execute("INSERT INTO employment_categories (campus_id, name, stage, term_months, max_total_months) VALUES (?, ?, ?, ?, ?)", [CAMPUS, name, stage, term, max]);

// Migration 0043 against a real MySQL.
describe("migration 0043 — employment categories, settings and rights", () => {
  it("has the five policy categories for the campus", async () => {
    const [rows] = await db.query("SELECT name, stage, term_months, max_total_months, has_probation, is_pf_esi_eligible FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 5", [CAMPUS]);
    expect(rows.map((r) => r.stage)).toEqual(["NATS", "TRAINEE", "CONTRACT", "PERMANENT", "POST_RETIREMENT"]);
    const post = rows.find((r) => r.stage === "POST_RETIREMENT");
    expect(post).toMatchObject({ term_months: 6, max_total_months: 36, has_probation: 0 });
    expect(rows.find((r) => r.stage === "PERMANENT").term_months).toBeNull();
  });

  it("refuses a Permanent category with a term, and a term-based category without one", async () => {
    await expect(insert(unique("Perm"), "PERMANENT", 12)).rejects.toBeTruthy();
    await expect(insert(unique("Contract"), "CONTRACT", null)).rejects.toBeTruthy();
    await expect(insert(unique("Contract ok"), "CONTRACT", 12)).resolves.toBeTruthy();
  });

  it("allows a total cap only for Post-retirement, and never below one term", async () => {
    await expect(insert(unique("Contract cap"), "CONTRACT", 12, 36)).rejects.toBeTruthy();
    await expect(insert(unique("Post low"), "POST_RETIREMENT", 6, 3)).rejects.toBeTruthy();
    await expect(insert(unique("Post ok"), "POST_RETIREMENT", 6, 36)).resolves.toBeTruthy();
  });

  it("refuses a second category with the same name in the campus, ignoring case", async () => {
    const name = unique("Dup");
    await insert(name, "CONTRACT", 12);
    await expect(insert(name.toLowerCase(), "CONTRACT", 12)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("has the five policy settings with their default values", async () => {
    const [rows] = await db.query("SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE 'hr.%'");
    const byKey = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
    expect(byKey).toMatchObject({
      "hr.reengage_max_gap_days": "30",
      "hr.probation_days": "180",
      "hr.probation_extension_max_days": "60",
      "hr.probation_total_max_days": "240",
      "hr.renewal_review_days": "60",
    });
  });

  // The 12 rights of migration 0043, plus HR.PROBATION.ACCESS (migration 0071: the left-menu entry "Probation confirmation").
  it("has the 13 rights, held by ADMIN and SUPER_ADMIN and not by VIEWER", async () => {
    const like = "(p.code LIKE 'HR.CATEGORY.%' OR p.code LIKE 'HR.POLICY.%' OR p.code LIKE 'HR.RENEWAL.%' OR p.code LIKE 'HR.PROBATION.%')";
    const [[all]] = await db.query(`SELECT COUNT(*) AS n FROM permissions p WHERE ${like}`);
    expect(Number(all.n)).toBe(13);
    for (const code of ["ADMIN", "SUPER_ADMIN"]) {
      const [[held]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND ${like}`, [await roleId(code)]);
      expect(Number(held.n), code).toBe(13);
    }
    const [[viewer]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND ${like}`, [await roleId("VIEWER")]);
    expect(Number(viewer.n)).toBe(0);
  });
});
