import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/roster/repositories/rosterRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

let CAMPUS;
let ORG;
let DESIGNATION;
let DEPT_A;
let DEPT_B;
let SHIFT_OK;
let SHIFT_INACTIVE;
let SHIFT_OUTSIDE;
let STAYER; // employment assigned to department A all month
let MOVER; // employment moved from A to B on 2027-03-16
let STAYER_TERM;
let MOVER_TERM;

const ALL = { all: true, organizationIds: [], departmentIds: [], self: false };

async function employee(name) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, name]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  return { term, employmentId };
}
const assign = (term, department, from, to = null) =>
  db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)", [term, ORG, department, DESIGNATION, from, to]);
const shift = async (code, { active = 1 } = {}) => {
  const [r] = await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time, is_active) VALUES (?, ?, ?, 'WORK', '08:00', '14:00', ?)", [CAMPUS, unique(code).slice(0, 18), unique("Shift"), active]);
  return Number(r.insertId);
};

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [des] = await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RR").slice(0, 28), unique("Roster designation")]);
  DESIGNATION = Number(des.insertId);
  const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RD").slice(0, 28), unique(name)]))[0].insertId);
  DEPT_A = await dept("Roster A");
  DEPT_B = await dept("Roster B");
  SHIFT_OK = await shift("OK");
  SHIFT_INACTIVE = await shift("IN", { active: 0 });
  SHIFT_OUTSIDE = await shift("OUT");
  for (const id of [SHIFT_OK, SHIFT_INACTIVE]) await db.execute("INSERT INTO department_shifts (department_id, shift_id) VALUES (?, ?)", [DEPT_A, id]);
  const stayer = await employee(unique("Stayer"));
  const mover = await employee(unique("Mover"));
  STAYER = stayer.employmentId;
  STAYER_TERM = stayer.term;
  MOVER = mover.employmentId;
  MOVER_TERM = mover.term;
  await assign(STAYER_TERM, DEPT_A, "2027-03-01");
  await assign(MOVER_TERM, DEPT_A, "2027-03-01", "2027-03-15");
  await assign(MOVER_TERM, DEPT_B, "2027-03-16");
});
afterAll(closePool);

describe("roster repository - people and assignment windows", () => {
  it("lists both employees for the whole month in department A, only the stayer in department B's first half", async () => {
    const a = await repo.listPeople(CAMPUS, DEPT_A, "2027-03-01", "2027-03-31");
    expect(a.rows.map((r) => r.employmentId)).toEqual(expect.arrayContaining([STAYER, MOVER]));
    const bFirstHalf = await repo.listPeople(CAMPUS, DEPT_B, "2027-03-01", "2027-03-15");
    expect(bFirstHalf.rows.map((r) => r.employmentId)).not.toContain(MOVER);
    const bSecondHalf = await repo.listPeople(CAMPUS, DEPT_B, "2027-03-16", "2027-03-31");
    expect(bSecondHalf.rows.map((r) => r.employmentId)).toContain(MOVER);
  });

  it("never returns the internal Emp ID", async () => {
    const { rows } = await repo.listPeople(CAMPUS, DEPT_A, "2027-03-01", "2027-03-31");
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(["empNo", "employmentId", "fullName"]);
    }
  });

  it("clips the assignment windows: the mover is in A to the 15th and in B from the 16th", async () => {
    const inA = await repo.listAssignmentWindows(DEPT_A, [MOVER], "2027-03-01", "2027-03-31");
    expect(inA).toEqual([expect.objectContaining({ employmentId: MOVER, employeeId: MOVER_TERM, from: "2027-03-01", to: "2027-03-15" })]);
    const inB = await repo.listAssignmentWindows(DEPT_B, [MOVER], "2027-03-01", "2027-03-31");
    expect(inB).toEqual([expect.objectContaining({ from: "2027-03-16", to: "2027-03-31" })]);
  });

  it("searches by name and pages the list", async () => {
    const found = await repo.listPeople(CAMPUS, DEPT_A, "2027-03-01", "2027-03-31", { search: "Stayer" });
    expect(found.rows.map((r) => r.employmentId)).toContain(STAYER);
    expect(found.rows.map((r) => r.employmentId)).not.toContain(MOVER);
    const paged = await repo.listPeople(CAMPUS, DEPT_A, "2027-03-01", "2027-03-31", { limit: 1, offset: 0 });
    expect(paged.rows).toHaveLength(1);
    expect(paged.total).toBeGreaterThanOrEqual(2);
  });
});

describe("roster repository - departments, duty codes and holidays", () => {
  it("getDepartment is limited to the campus and reports children", async () => {
    expect(await repo.getDepartment(CAMPUS, DEPT_A)).toMatchObject({ id: DEPT_A, organizationId: ORG, hasChildren: false });
    expect(await repo.getDepartment(CAMPUS + 9_999_999, DEPT_A)).toBeNull();
  });

  it("listDepartments honours a department scope in SQL", async () => {
    const some = await repo.listDepartments(CAMPUS, { scope: { all: false, organizationIds: [], departmentIds: [DEPT_A], self: false }, user: { id: 1 } });
    expect(some.map((d) => d.id)).toEqual([DEPT_A]);
    const none = await repo.listDepartments(CAMPUS, { scope: { all: false, organizationIds: [], departmentIds: [], self: false }, user: { id: 1 } });
    expect(none).toEqual([]);
    const all = await repo.listDepartments(CAMPUS, { scope: ALL, user: { id: 1 } });
    expect(all.map((d) => d.id)).toEqual(expect.arrayContaining([DEPT_A, DEPT_B]));
  });

  it("listApprovedShifts returns only active shifts of the department's matrix", async () => {
    const ids = (await repo.listApprovedShifts(DEPT_A)).map((s) => s.id);
    expect(ids).toContain(SHIFT_OK);
    expect(ids).not.toContain(SHIFT_INACTIVE);
    expect(ids).not.toContain(SHIFT_OUTSIDE);
    expect(await repo.listApprovedShifts(DEPT_B)).toEqual([]);
  });

  it("listHolidays respects holiday_organizations", async () => {
    const otherOrg = await one("SELECT id FROM organizations WHERE campus_id = ? AND id <> ? ORDER BY id LIMIT 1", [CAMPUS, ORG]);
    const [everyone] = await db.execute("INSERT INTO holidays (campus_id, holiday_date, name) VALUES (?, '2027-03-10', ?)", [CAMPUS, unique("Everyone")]);
    const [limited] = await db.execute("INSERT INTO holidays (campus_id, holiday_date, name) VALUES (?, '2027-03-11', ?)", [CAMPUS, unique("Limited")]);
    if (otherOrg) await db.execute("INSERT INTO holiday_organizations (holiday_id, organization_id) VALUES (?, ?)", [limited.insertId, otherOrg.id]);
    const days = (await repo.listHolidays(CAMPUS, ORG, "2027-03-01", "2027-03-31")).map((h) => h.date);
    expect(days).toContain("2027-03-10");
    if (otherOrg) expect(days).not.toContain("2027-03-11");
    expect(everyone.insertId).toBeTruthy();
  });
});

describe("roster repository - periods, entries and history", () => {
  const base = (periodId, employmentId, employeeId, date, shiftId) => ({ campusId: CAMPUS, periodId, employmentId, employeeId, departmentId: DEPT_A, organizationId: ORG, date, slotNo: 1, shiftId, source: "MANUAL" });

  it("ensurePeriod is idempotent and the token moves forward on refresh", async () => {
    await withTransaction(async (conn) => {
      const first = await repo.ensurePeriod({ campusId: CAMPUS, departmentId: DEPT_A, monthIso: "2027-04-01", userId: null }, conn);
      const second = await repo.ensurePeriod({ campusId: CAMPUS, departmentId: DEPT_A, monthIso: "2027-04-01", userId: null }, conn);
      expect(second).toBe(first);
      const before = await repo.getPeriodForUpdate(DEPT_A, "2027-04-01", conn);
      const after = await repo.refreshPeriod(first, null, conn);
      expect(after.token > before.token).toBe(true);
    });
  });

  it("upserting the same cell twice leaves one row with the last shift; deleting removes it", async () => {
    await withTransaction(async (conn) => {
      const period = await repo.ensurePeriod({ campusId: CAMPUS, departmentId: DEPT_A, monthIso: "2027-05-01", userId: null }, conn);
      await repo.upsertEntries([base(period, STAYER, STAYER_TERM, "2027-05-03", SHIFT_OK)], null, conn);
      await repo.upsertEntries([base(period, STAYER, STAYER_TERM, "2027-05-03", SHIFT_INACTIVE)], null, conn);
      const rows = await repo.listEntries(DEPT_A, [STAYER], "2027-05-01", "2027-05-31", conn);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ shiftId: SHIFT_INACTIVE, slotNo: 1, date: "2027-05-03" });
      expect(await repo.getEntriesForCells(DEPT_A, [{ employmentId: STAYER, date: "2027-05-03", slotNo: 1 }], conn)).toHaveLength(1);
      await repo.deleteEntries(DEPT_A, [{ employmentId: STAYER, date: "2027-05-03", slotNo: 1 }], conn);
      expect(await repo.listEntries(DEPT_A, [STAYER], "2027-05-01", "2027-05-31", conn)).toEqual([]);
    });
  });

  it("the published baseline writes one PUBLISHED history row per entry", async () => {
    await withTransaction(async (conn) => {
      const period = await repo.ensurePeriod({ campusId: CAMPUS, departmentId: DEPT_A, monthIso: "2027-06-01", userId: null }, conn);
      await repo.upsertEntries(
        [base(period, STAYER, STAYER_TERM, "2027-06-01", SHIFT_OK), base(period, STAYER, STAYER_TERM, "2027-06-02", SHIFT_OK)],
        null,
        conn,
      );
      const written = await repo.insertPublishedBaseline(period, "11111111-1111-4111-8111-111111111111", null, conn);
      expect(written).toBe(2);
      const [rows] = await conn.execute("SELECT change_kind, old_shift_id, new_shift_id FROM roster_entry_history WHERE period_id = ?", [period]);
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.change_kind === "PUBLISHED" && r.old_shift_id == null && Number(r.new_shift_id) === SHIFT_OK)).toBe(true);
    });
  });

  it("listEntries ignores entries recorded for another department", async () => {
    await withTransaction(async (conn) => {
      const period = await repo.ensurePeriod({ campusId: CAMPUS, departmentId: DEPT_B, monthIso: "2027-07-01", userId: null }, conn);
      await repo.upsertEntries([{ ...base(period, MOVER, MOVER_TERM, "2027-07-20", SHIFT_OK), departmentId: DEPT_B }], null, conn);
      expect(await repo.listEntries(DEPT_A, [MOVER], "2027-07-01", "2027-07-31", conn)).toEqual([]);
      expect(await repo.listEntries(DEPT_B, [MOVER], "2027-07-01", "2027-07-31", conn)).toHaveLength(1);
    });
  });

  it("an empty employment list returns nothing without querying", async () => {
    expect(await repo.listEntries(DEPT_A, [], "2027-03-01", "2027-03-31")).toEqual([]);
    expect(await repo.listAssignmentWindows(DEPT_A, [], "2027-03-01", "2027-03-31")).toEqual([]);
  });
});
