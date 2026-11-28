import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/shift/repositories/shiftRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let DEPARTMENTS;
beforeAll(async () => {
  CAMPUS = await campusId();
  const [rows] = await db.query(
    "SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? ORDER BY d.id LIMIT 4",
    [CAMPUS],
  );
  DEPARTMENTS = rows.map((r) => Number(r.id));
});
afterAll(closePool);

// Codes are 20 characters at most: a short unique suffix per test run.
let counter = 0;
const code = () => `T${(Date.now() % 1_000_000).toString(36)}${++counter}`.toUpperCase().slice(0, 20);
const data = (patch = {}) => ({
  campusId: CAMPUS, createdBy: null, code: code(), name: unique("Shift"), kind: "WORK", startTime: "07:00", endTime: "15:00", crossesMidnight: false,
  breakStart: null, breakEnd: null, inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null, isNightShift: false, ...patch,
});

// The repository's SQL against the real schema (migration 0052).
describe("shiftRepository on MySQL", () => {
  it("round-trips the times as HH:MM, the flags and the punch windows", async () => {
    const d = data({ startTime: "19:00", endTime: "07:00", crossesMidnight: true, breakStart: "23:30", breakEnd: "00:00", inWindowStart: "18:00", inWindowEnd: "19:30", outWindowStart: "06:30", outWindowEnd: "09:00", isNightShift: true });
    const id = await repo.insertRow(d);
    expect(await repo.getRow(id)).toMatchObject({
      code: d.code, kind: "WORK", start_time: "19:00", end_time: "07:00", crosses_midnight: 1, break_start: "23:30", break_end: "00:00",
      in_window_start: "18:00", in_window_end: "19:30", out_window_start: "06:30", out_window_end: "09:00", is_night_shift: 1, is_active: 1,
    });
    await repo.updateRow(id, { ...d, name: `${d.name}2`, crossesMidnight: false, startTime: "08:00", endTime: "16:00", isNightShift: false, isActive: true, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ name: `${d.name}2`, start_time: "08:00", end_time: "16:00", crosses_midnight: 0, is_night_shift: 0 });
  });

  it("stores an off shift with no times, and the CHECK refuses a WORK shift without them", async () => {
    const id = await repo.insertRow(data({ kind: "WEEKLY_OFF", startTime: null, endTime: null }));
    expect(await repo.getRow(id)).toMatchObject({ kind: "WEEKLY_OFF", start_time: null, end_time: null });
    await expect(repo.insertRow(data({ startTime: null }))).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(repo.insertRow(data({ endTime: null }))).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });

  it("refuses the same code twice in a campus, and finds a code exactly", async () => {
    const d = data();
    const id = await repo.insertRow(d);
    await expect(repo.insertRow(data({ code: d.code.toLowerCase() }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(Number((await repo.findByCode(CAMPUS, d.code)).id)).toBe(Number(id));
    expect(await repo.findByCode(CAMPUS, "NOSUCHCODE")).toBeNull();
  });

  it("deactivates and reactivates, and listActive hides the inactive one", async () => {
    const id = await repo.insertRow(data());
    await repo.setActive(id, false, null);
    expect(await repo.getRow(id)).toMatchObject({ is_active: 0 });
    expect((await repo.listActive(CAMPUS)).map((r) => Number(r.id))).not.toContain(Number(id));
    await repo.setActive(id, true, null);
    expect((await repo.listActive(CAMPUS)).map((r) => Number(r.id))).toContain(Number(id));
  });

  it("lists a bounded page with a count, a search and the department count", async () => {
    const d = data({ name: unique("Searchable") });
    const id = await repo.insertRow(d);
    await repo.insertDepartments(id, DEPARTMENTS.slice(0, 2), null);
    const found = await repo.listRows(CAMPUS, { search: d.code, limit: 5, offset: 0 });
    expect(found.map((r) => r.code)).toContain(d.code);
    expect(Number(found.find((r) => r.code === d.code).department_count)).toBe(2);
    expect((await repo.listRows(CAMPUS, { limit: 3, offset: 0 })).length).toBeLessThanOrEqual(3);
    expect(await repo.countRows(CAMPUS, { search: "zzz-no-such-shift" })).toBe(0);
  });

  it("maps departments to a shift once each (the primary key refuses a repeat) and removes some", async () => {
    const id = await repo.insertRow(data());
    await repo.insertDepartments(id, DEPARTMENTS.slice(0, 3), null);
    expect(await repo.listDepartmentIds(id)).toEqual(DEPARTMENTS.slice(0, 3));
    await expect(repo.insertDepartments(id, [DEPARTMENTS[0]], null)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await repo.deleteDepartments(id, [DEPARTMENTS[0]]);
    expect(await repo.listDepartmentIds(id)).toEqual(DEPARTMENTS.slice(1, 3));
  });

  it("replacing the matrix is atomic: a failure in the same transaction leaves the old set", async () => {
    const id = await repo.insertRow(data());
    await repo.insertDepartments(id, DEPARTMENTS.slice(0, 2), null);
    await expect(
      withTransaction(async (conn) => {
        await repo.deleteDepartments(id, DEPARTMENTS.slice(0, 2), conn);
        await repo.insertDepartments(id, [DEPARTMENTS[2], 999999999], null, conn); // the second id is not a department: the foreign key refuses
      }),
    ).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    expect(await repo.listDepartmentIds(id)).toEqual(DEPARTMENTS.slice(0, 2));
  });

  it("a department deactivated later stays mapped, and deactivating the shift keeps its matrix", async () => {
    const id = await repo.insertRow(data());
    const target = DEPARTMENTS[3] ?? DEPARTMENTS[0];
    await repo.insertDepartments(id, [target], null);
    const before = await one("SELECT is_active FROM departments WHERE id = ?", [target]);
    await db.execute("UPDATE departments SET is_active = 0 WHERE id = ?", [target]);
    try {
      expect(await repo.listDepartmentIds(id)).toEqual([target]);
      await repo.setActive(id, false, null);
      expect(await repo.listDepartmentIds(id)).toEqual([target]);
    } finally {
      await db.execute("UPDATE departments SET is_active = ? WHERE id = ?", [before.is_active, target]);
    }
  });

  it("bumpToken moves the token strictly forward and the locked read returns it", async () => {
    const id = await repo.insertRow(data());
    const first = (await repo.getRow(id)).updated_token;
    const next = await withTransaction((conn) => repo.bumpToken(id, null, conn));
    expect(Date.parse(next)).toBeGreaterThan(Date.parse(first));
    expect((await repo.getRow(id)).updated_token).toBe(next);
    await withTransaction(async (conn) => {
      expect((await repo.getRowForUpdate(id, conn)).updated_token).toBe(next);
      await expect(db.execute("SELECT id FROM shifts WHERE id = ? FOR UPDATE NOWAIT", [id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
  });
});
