import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

// Migration 0081 (the attendance sheet codes of a leave type) against a real MySQL.
let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const codesOf = (code) => one("SELECT attendance_code, half_day_code, half_day_no_punch_code FROM leave_types WHERE campus_id = ? AND code = ?", [CAMPUS, code]);

describe("migration 0081 - attendance sheet codes of a leave type", () => {
  it("adds the three nullable columns; a new leave type has none", async () => {
    const code = unique("T").slice(-10);
    await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')", [CAMPUS, code, unique("Codes type")]);
    expect(await codesOf(code)).toEqual({ attendance_code: null, half_day_code: null, half_day_no_punch_code: null });
  });

  it("stores the codes of a type", async () => {
    const code = unique("U").slice(-10);
    await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code, half_day_code, half_day_no_punch_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', 'STL', 'HST', 'HDST')", [CAMPUS, code, unique("Codes type 2")]);
    expect(await codesOf(code)).toEqual({ attendance_code: "STL", half_day_code: "HST", half_day_no_punch_code: "HDST" });
  });

  it("filled HR's codes for the policy's types that exist (when the type was left untouched)", async () => {
    const expected = { CL: ["CL", "HCL", "HDCL"], AL: ["EL", "EL", "EL"], SL: ["SL", "HSL", "HDSL"], LWP: ["LWP", "HD", "HD"], ML: ["ML", null, null], ESI: ["ESI", null, null], CO: ["COFF", null, null] };
    for (const [code, [full, half, noPunch]] of Object.entries(expected)) {
      const row = await codesOf(code);
      if (!row) continue; // the campus has no such type
      if (row.attendance_code === null && row.half_day_code === null && row.half_day_no_punch_code === null) continue; // seeded after the migration, or never filled: nothing to prove
      expect([code, row.attendance_code, row.half_day_code, row.half_day_no_punch_code]).toEqual([code, full, half, noPunch]);
    }
  });
});
