import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { closePool } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// Needs the throwaway chams_test database with migration 0060 applied (npm run test:integration).
describe("migration 0060 — intake and completion schema", () => {
  it("adds the four profile columns", async () => {
    const [rows] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'person_profiles'");
    const names = rows.map((r) => r.COLUMN_NAME);
    for (const column of ["secondary_phone", "is_doctor", "doctor_type_id", "grade_id"]) expect(names).toContain(column);
  });

  it("seeds 15 completion fields per campus, 8 counted, 2 doctor-only", async () => {
    const [[row]] = await db.query("SELECT COUNT(*) AS n, SUM(counts) AS counted, SUM(doctor_only) AS doctor FROM profile_completion_fields GROUP BY campus_id LIMIT 1");
    expect(Number(row.n)).toBe(15);
    expect(Number(row.counted)).toBe(8);
    expect(Number(row.doctor)).toBe(2);
  });

  it("adds the joining-date settings and the HR_MANAGER role", async () => {
    const [settings] = await db.query("SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN ('hr.joining_backdate_max_days','hr.joining_future_max_days')");
    expect(Object.fromEntries(settings.map((s) => [s.setting_key, s.setting_value]))).toMatchObject({ "hr.joining_backdate_max_days": "30", "hr.joining_future_max_days": "30" });
    const [roles] = await db.query("SELECT code FROM roles WHERE code = 'HR_MANAGER'");
    expect(roles).toHaveLength(1);
  });
});
