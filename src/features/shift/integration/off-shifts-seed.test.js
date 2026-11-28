import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { OFF_SHIFTS, seedOffShifts } from "../../../../database/seeds/off-shifts.js";

let CAMPUS;
let ORG;
let DEPT_A;
let DEPT_B;

const shiftRow = (code) => one("SELECT id, name, kind, start_time, end_time, is_active FROM shifts WHERE campus_id = ? AND code = ?", [CAMPUS, code]);
const matrix = async (shiftId) => {
  const [rows] = await db.execute("SELECT department_id FROM department_shifts WHERE shift_id = ?", [shiftId]);
  return new Set(rows.map((r) => Number(r.department_id)));
};
// Removes a code and its matrix, the state before the seed ever ran.
async function remove(code) {
  const row = await shiftRow(code);
  if (!row) return;
  await db.execute("DELETE FROM department_shifts WHERE shift_id = ?", [row.id]);
  await db.execute("DELETE FROM shifts WHERE id = ?", [row.id]);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("OS").slice(0, 28), unique(name)]))[0].insertId);
  DEPT_A = await dept("Off shift A");
  DEPT_B = await dept("Off shift B");
});
afterAll(closePool);

describe("seedOffShifts", () => {
  it("creates a weekly off (WEEKLY_OFF) and a night off (OTHER_OFF) with no times", async () => {
    for (const [code] of OFF_SHIFTS) await remove(code);
    await seedOffShifts(db, CAMPUS);
    const weekly = await shiftRow("WO");
    const night = await shiftRow("NO");
    expect(weekly).toMatchObject({ name: "Weekly off", kind: "WEEKLY_OFF", start_time: null, end_time: null, is_active: 1 });
    expect(night).toMatchObject({ name: "Night off", kind: "OTHER_OFF", start_time: null, end_time: null, is_active: 1 });
  });

  it("approves a newly created code for every active department", async () => {
    const weekly = await shiftRow("WO");
    const approved = await matrix(Number(weekly.id));
    expect(approved.has(DEPT_A)).toBe(true);
    expect(approved.has(DEPT_B)).toBe(true);
  });

  it("does not approve it for an inactive department", async () => {
    await remove("WO");
    const inactive = Number((await db.execute("INSERT INTO departments (organization_id, code, name, is_active) VALUES (?, ?, ?, 0)", [ORG, unique("OI").slice(0, 28), unique("Off shift inactive")]))[0].insertId);
    await seedOffShifts(db, CAMPUS);
    expect((await matrix(Number((await shiftRow("WO")).id))).has(inactive)).toBe(false);
  });

  it("is idempotent: a second run creates nothing, keeps an edit, and never re-approves a department that was removed", async () => {
    const weekly = await shiftRow("WO");
    await db.execute("UPDATE shifts SET name = 'Weekly off (edited)' WHERE id = ?", [weekly.id]);
    await db.execute("DELETE FROM department_shifts WHERE shift_id = ? AND department_id = ?", [weekly.id, DEPT_A]);
    await seedOffShifts(db, CAMPUS);
    const [[count]] = await db.query("SELECT COUNT(*) AS n FROM shifts WHERE campus_id = ? AND code = 'WO'", [CAMPUS]);
    expect(Number(count.n)).toBe(1);
    expect((await shiftRow("WO")).name).toBe("Weekly off (edited)");
    const approved = await matrix(Number(weekly.id));
    expect(approved.has(DEPT_A)).toBe(false); // the removal stands
    expect(approved.has(DEPT_B)).toBe(true);
  });

  it("leaves the imported work shifts alone", async () => {
    const [[before]] = await db.query("SELECT COUNT(*) AS n FROM shifts WHERE campus_id = ? AND kind = 'WORK'", [CAMPUS]);
    await seedOffShifts(db, CAMPUS);
    const [[after]] = await db.query("SELECT COUNT(*) AS n FROM shifts WHERE campus_id = ? AND kind = 'WORK'", [CAMPUS]);
    expect(Number(after.n)).toBe(Number(before.n));
  });
});
