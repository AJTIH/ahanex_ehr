import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, roleId, unique } from "../../../../test-support/integration-db.js";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const repo = await import("@/features/roster/repositories/rosterRepository");
const { rosterService } = await import("@/features/roster/services/rosterService");
const { rosterQueryService } = await import("@/features/roster/services/rosterQueryService");

// Far-future months, so no other test's data or the real clock matters: every call passes its own `now`.
const OPEN = new Date("2031-03-10T06:00:00Z"); // March 2031 and later are open
const LOCKED_AFTER = new Date("2031-04-01T12:30:00Z"); // 18:00 IST on 1 April: March 2031 is locked

let CAMPUS;
let ORG;
let DESIGNATION;
let DEPT;
let OTHER_DEPT;
let SHIFT_A;
let SHIFT_B;
let STAYER;
let MOVER;
let head;
let incharge;
let outsider; // is departments.head_user_id of DEPT but holds no roster role

async function employee(name, assignments) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, name]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2030-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  for (const [department, from, to] of assignments) {
    await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)", [term, ORG, department, DESIGNATION, from, to]);
  }
  return employmentId;
}
const withRole = async (roleCode, department) => {
  const userId = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }); // placeholder role replaced below
  await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [userId]);
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'DEPARTMENT', ?)", [userId, await roleId(roleCode), CAMPUS, department]);
  return actorFor(userId, CAMPUS);
};
const tokenOf = async (month) => (await repo.getPeriod(DEPT, month))?.token ?? null;
const cell = (employmentId, date, shiftId) => ({ employmentId, date, shiftId });

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [des] = await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RS").slice(0, 28), unique("Roster service designation")]);
  DESIGNATION = Number(des.insertId);
  const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RS").slice(0, 28), unique(name)]))[0].insertId);
  DEPT = await dept("Roster service A");
  OTHER_DEPT = await dept("Roster service B");
  const shift = async (code) => Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '08:00', '14:00')", [CAMPUS, unique(code).slice(0, 18), unique("Shift")]))[0].insertId);
  SHIFT_A = await shift("A");
  SHIFT_B = await shift("B");
  for (const id of [SHIFT_A, SHIFT_B]) await db.execute("INSERT INTO department_shifts (department_id, shift_id) VALUES (?, ?)", [DEPT, id]);
  STAYER = await employee(unique("Stayer"), [[DEPT, "2030-01-05", null]]);
  MOVER = await employee(unique("Mover"), [[DEPT, "2030-01-05", "2031-03-15"], [OTHER_DEPT, "2031-03-16", null]]);
  head = await withRole("ROSTER_HEAD", DEPT);
  incharge = await withRole("ROSTER_INCHARGE", DEPT);
  const outsiderId = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [outsiderId]);
  await db.execute("UPDATE departments SET head_user_id = ? WHERE id = ?", [outsiderId, DEPT]);
  outsider = await actorFor(outsiderId, CAMPUS);
});
afterAll(closePool);

describe("rosterService (real database)", () => {
  it("saves with the token: the second save with the first token is a conflict", async () => {
    const first = await rosterService.save(incharge, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-02", SHIFT_A)], tokens: { "2031-03-01": null } }, { now: OPEN });
    expect(first).toMatchObject({ saved: 1, cleared: 0 });
    const token = first.periods[0].token;
    expect(token).toBe(await tokenOf("2031-03-01"));
    await rosterService.save(incharge, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-03", SHIFT_B)], tokens: { "2031-03-01": token } }, { now: OPEN });
    await expect(
      rosterService.save(head, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-04", SHIFT_B)], tokens: { "2031-03-01": token } }, { now: OPEN }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("keeps a draft invisible to history: no history row before publish", async () => {
    const period = await repo.getPeriod(DEPT, "2031-03-01");
    const [rows] = await db.execute("SELECT COUNT(*) AS n FROM roster_entry_history WHERE period_id = ?", [period.id]);
    expect(Number(rows[0].n)).toBe(0);
  });

  it("refuses publish by the incharge, allows the head; then a change to a past day writes one CHANGED history row and the period stays published", async () => {
    const token = await tokenOf("2031-03-01");
    await expect(rosterService.publish(incharge, { departmentId: DEPT, month: "2031-03-01", token }, { now: OPEN })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const published = await rosterService.publish(head, { departmentId: DEPT, month: "2031-03-01", token }, { now: OPEN });
    expect(published).toMatchObject({ status: "PUBLISHED" });
    const period = await repo.getPeriod(DEPT, "2031-03-01");
    const [baseline] = await db.execute("SELECT COUNT(*) AS n FROM roster_entry_history WHERE period_id = ? AND change_kind = 'PUBLISHED'", [period.id]);
    expect(Number(baseline[0].n)).toBe(period.entryCount);

    await rosterService.save(incharge, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-02", SHIFT_B)], tokens: { "2031-03-01": published.token } }, { now: OPEN }); // 2 March is a past day
    const after = await repo.getPeriod(DEPT, "2031-03-01");
    expect(after.status).toBe("PUBLISHED");
    const [changed] = await db.execute("SELECT old_shift_id, new_shift_id FROM roster_entry_history WHERE period_id = ? AND change_kind = 'CHANGED'", [period.id]);
    expect(changed).toHaveLength(1);
    expect(Number(changed[0].old_shift_id)).toBe(SHIFT_A);
    expect(Number(changed[0].new_shift_id)).toBe(SHIFT_B);
  });

  it("refuses a locked month for the department (the head too) and writes nothing", async () => {
    const token = await tokenOf("2031-03-01");
    await expect(
      rosterService.save(head, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-10", SHIFT_A)], tokens: { "2031-03-01": token } }, { now: LOCKED_AFTER }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const entries = await repo.listEntries(DEPT, [STAYER], "2031-03-10", "2031-03-10");
    expect(entries).toEqual([]);
  });

  it("a save across a locked and an open month writes nothing (one transaction)", async () => {
    const changes = [cell(STAYER, "2031-03-30", SHIFT_A), cell(STAYER, "2031-04-02", SHIFT_A)];
    await expect(
      rosterService.save(head, { departmentId: DEPT, changes, tokens: { "2031-03-01": await tokenOf("2031-03-01"), "2031-04-01": null } }, { now: LOCKED_AFTER }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await repo.listEntries(DEPT, [STAYER], "2031-03-30", "2031-04-30")).toEqual([]);
    expect(await repo.getPeriod(DEPT, "2031-04-01")).toBeNull(); // the period created inside the failed transaction was rolled back
  });

  it("a transferred employee: refused in the old department after the transfer date, nothing before it for the new one", async () => {
    const token = await tokenOf("2031-03-01");
    await expect(
      rosterService.save(head, { departmentId: DEPT, changes: [cell(MOVER, "2031-03-16", SHIFT_A)], tokens: { "2031-03-01": token } }, { now: OPEN }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const ok = await rosterService.save(head, { departmentId: DEPT, changes: [cell(MOVER, "2031-03-15", SHIFT_A)], tokens: { "2031-03-01": token } }, { now: OPEN });
    expect(ok.saved).toBe(1);
  });

  it("refuses a duty code outside the department's matrix", async () => {
    const outside = Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '08:00', '14:00')", [CAMPUS, unique("X").slice(0, 18), unique("Outside")]))[0].insertId);
    await expect(
      rosterService.save(head, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-20", outside)], tokens: { "2031-03-01": await tokenOf("2031-03-01") } }, { now: OPEN }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("departments.head_user_id alone gives no right: the department's head user is refused to read, edit and publish", async () => {
    await expect(rosterQueryService.getGrid(outsider, { departmentId: DEPT, mode: "month", month: "2031-03" }, { now: OPEN })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(rosterService.save(outsider, { departmentId: DEPT, changes: [cell(STAYER, "2031-03-21", SHIFT_A)], tokens: { "2031-03-01": null } }, { now: OPEN })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(rosterService.publish(outsider, { departmentId: DEPT, month: "2031-03-01", token: "x" }, { now: OPEN })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a role scoped to the department gives no right on another department", async () => {
    await expect(rosterQueryService.getGrid(incharge, { departmentId: OTHER_DEPT, mode: "month", month: "2031-03" }, { now: OPEN })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("the grid returns the saved cells for the department, bounded to a page", async () => {
    const grid = await rosterQueryService.getGrid(incharge, { departmentId: DEPT, mode: "month", month: "2031-03", size: 50 }, { now: OPEN });
    const row = grid.rows.find((r) => r.employmentId === STAYER);
    expect(row.cells["2031-03-02"]).toMatchObject({ shiftId: SHIFT_B });
    expect(grid.periods[0]).toMatchObject({ status: "PUBLISHED", canEdit: true, canPublish: false });
    const moverRow = grid.rows.find((r) => r.employmentId === MOVER);
    expect(moverRow.assigned["2031-03-15"]).toBe(true);
    expect(moverRow.assigned["2031-03-16"]).toBe(false);
  });

  it("copy from the previous month fills only empty cells, and a second copy fills none", async () => {
    // February 2031 for the stayer: a code on every day.
    const token = await tokenOf("2031-02-01");
    await rosterService.save(head, { departmentId: DEPT, changes: Array.from({ length: 28 }, (_, i) => cell(STAYER, `2031-02-${String(i + 1).padStart(2, "0")}`, SHIFT_A)), tokens: { "2031-02-01": token } }, { now: new Date("2031-02-10T06:00:00Z") });
    const dry = await rosterService.copyPreviousMonth(head, { departmentId: DEPT, month: "2031-03-01", dryRun: true }, { now: OPEN });
    expect(dry.sourceMonth).toBe("2031-02-01");
    expect(dry.filled).toBeGreaterThan(0);
    const real = await rosterService.copyPreviousMonth(head, { departmentId: DEPT, month: "2031-03-01", dryRun: false }, { now: OPEN });
    expect(real.filled).toBe(dry.filled);
    const again = await rosterService.copyPreviousMonth(head, { departmentId: DEPT, month: "2031-03-01", dryRun: false }, { now: OPEN });
    expect(again.filled).toBe(0);
    // every cell now holds a duty: the ones the first copy wrote plus the ones that were already there
    expect(again.skipped.alreadyFilled).toBe(real.filled + real.skipped.alreadyFilled);
    const entries = await repo.listEntries(DEPT, [STAYER], "2031-03-01", "2031-03-31");
    expect(entries.find((e) => e.date === "2031-03-02").shiftId).toBe(SHIFT_B); // the existing cell was kept
  });
});
