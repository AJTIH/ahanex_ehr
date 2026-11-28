import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/attendance/repositories/teamAttendanceRepository";
import * as punchRepo from "@/features/attendance/repositories/myAttendanceRepository";
import * as rosterRepo from "@/features/roster/repositories/rosterRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// Real MySQL (chams_test). Who is a head of department, the departments below, and the people of those departments.
//
//   ROOT (head: HEAD_USER by a live HEAD row)            people: ROOT_EMP
//     CHILD (no head of its own)                         people: CHILD_EMP
//       GRAND                                            people: GRAND_EMP
//   OTHER (head: FALLBACK_USER by departments.head_user_id only)    people: OTHER_EMP
//   POINTER (its live HEAD row points at ROOT's head)    people: -
//   INACTIVE (child of ROOT, switched off)               people: -
let CAMPUS;
let ORG;
let DESIGNATION;
let ROOT;
let CHILD;
let GRAND;
let OTHER;
let POINTER;
let INACTIVE;
let HEAD_USER;
let FALLBACK_USER;
let STRANGER;
const EMP = {};
const DAY = "2027-03-15";

const dept = async (name, { parent = null, head = null, active = 1 } = {}) =>
  Number((await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name, head_user_id, is_active) VALUES (?, ?, ?, ?, ?, ?)", [ORG, parent, unique("TD").slice(0, 28), unique(name), head, active]))[0].insertId);
const headRow = (department, { userId = null, source = null, from = "2027-01-01", to = null, active = 1 }) =>
  db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, source_department_id, effective_from, effective_to, is_active) VALUES (?, 'HEAD', ?, ?, ?, ?, ?)", [department, userId, source, from, to, active]);
async function employee(label, department, { from = "2027-01-01", to = null } = {}) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const row = await one("SELECT employment_id, employee_no FROM employees WHERE id = ?", [term]);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)", [term, ORG, department, DESIGNATION, from, to]);
  return { term, employmentId: Number(row.employment_id), empNo: String(row.employee_no) };
}

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [des] = await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("TA").slice(0, 28), unique("Team attendance designation")]);
  DESIGNATION = Number(des.insertId);
  HEAD_USER = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
  FALLBACK_USER = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
  STRANGER = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
  ROOT = await dept("Root");
  CHILD = await dept("Child", { parent: ROOT });
  GRAND = await dept("Grand", { parent: CHILD });
  INACTIVE = await dept("Inactive", { parent: ROOT, active: 0 });
  OTHER = await dept("Other", { head: FALLBACK_USER });
  POINTER = await dept("Pointer");
  await headRow(ROOT, { userId: HEAD_USER });
  await headRow(POINTER, { source: ROOT });
  EMP.root = await employee("Root", ROOT);
  EMP.child = await employee("Child", CHILD);
  EMP.grand = await employee("Grand", GRAND);
  EMP.other = await employee("Other", OTHER);
  EMP.moved = await employee("Moved", ROOT, { from: "2027-01-01", to: "2027-02-28" }); // left the department before March
});
afterAll(closePool);

describe("headedDepartmentIds", () => {
  it("a live HEAD row names the user: the department is theirs, and so is the one that points at it", async () => {
    const ids = await repo.headedDepartmentIds(HEAD_USER, CAMPUS, DAY);
    expect(ids).toEqual(expect.arrayContaining([ROOT, POINTER]));
    expect(ids).not.toContain(CHILD); // children come from the tree, not from here
    expect(ids).not.toContain(OTHER);
  });

  it("departments.head_user_id counts only while the department has no live HEAD row", async () => {
    expect(await repo.headedDepartmentIds(FALLBACK_USER, CAMPUS, DAY)).toEqual([OTHER]);
    await headRow(OTHER, { userId: STRANGER, from: "2027-03-01" });
    expect(await repo.headedDepartmentIds(FALLBACK_USER, CAMPUS, DAY)).toEqual([]); // a HEAD row is now in force: the record's head gives way
    expect(await repo.headedDepartmentIds(STRANGER, CAMPUS, DAY)).toEqual([OTHER]);
    expect(await repo.headedDepartmentIds(FALLBACK_USER, CAMPUS, "2027-02-01")).toEqual([OTHER]); // before the row started
  });

  it("an ended row, a switched-off row and a row that has not started give nothing", async () => {
    const user = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    const d = await dept("Dated");
    await headRow(d, { userId: user, from: "2026-01-01", to: "2026-12-31" });
    await headRow(d, { userId: user, active: 0 });
    await headRow(d, { userId: user, from: "2028-01-01" });
    expect(await repo.headedDepartmentIds(user, CAMPUS, DAY)).toEqual([]);
    expect(await repo.headedDepartmentIds(user, CAMPUS, "2026-06-01")).toEqual([d]);
  });

  it("a stranger heads nothing, and another campus's departments are not returned", async () => {
    expect(await repo.headedDepartmentIds(STRANGER, CAMPUS + 9999, DAY)).toEqual([]);
    expect(await repo.headedDepartmentIds(HEAD_USER, CAMPUS + 9999, DAY)).toEqual([]);
  });
});

describe("listDepartmentTree", () => {
  it("returns the roots and everything below them with the depth, and leaves out an inactive child", async () => {
    const tree = await repo.listDepartmentTree(CAMPUS, [ROOT]);
    expect(tree.map((d) => [d.id, d.depth]).sort()).toEqual([[ROOT, 0], [CHILD, 1], [GRAND, 2]].sort());
    expect(tree.map((d) => d.id)).not.toContain(INACTIVE);
  });

  it("nested roots give each department once, at its shallowest depth", async () => {
    const tree = await repo.listDepartmentTree(CAMPUS, [ROOT, CHILD]);
    expect(tree.filter((d) => d.id === CHILD)).toHaveLength(1);
    expect(tree.find((d) => d.id === CHILD).depth).toBe(0);
  });

  it("nothing for no roots or for a campus the departments do not belong to", async () => {
    expect(await repo.listDepartmentTree(CAMPUS, [])).toEqual([]);
    expect(await repo.listDepartmentTree(CAMPUS + 9999, [ROOT])).toEqual([]);
  });
});

describe("listPeople", () => {
  it("lists the people of the departments in the month by Emp No, with the department name, and never the Emp ID", async () => {
    const { rows, total } = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31");
    expect(rows.map((r) => r.employmentId).sort()).toEqual([EMP.root.employmentId, EMP.child.employmentId, EMP.grand.employmentId].sort());
    expect(total).toBe(3);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["departmentName", "empNo", "employmentId", "endedOn", "fullName", "organizationId", "startedOn"]);
    expect(rows.find((r) => r.employmentId === EMP.child.employmentId).departmentName).toContain("CHILD");
  });

  it("does not list a person of a department outside the set, nor one who left the department before the month", async () => {
    const { rows } = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31");
    expect(rows.map((r) => r.employmentId)).not.toContain(EMP.other.employmentId);
    expect(rows.map((r) => r.employmentId)).not.toContain(EMP.moved.employmentId);
    const february = await repo.listPeople(CAMPUS, [ROOT], "2027-02-01", "2027-02-28");
    expect(february.rows.map((r) => r.employmentId)).toContain(EMP.moved.employmentId);
  });

  it("searches by Emp No (prefix) and by name, and pages", async () => {
    const byNo = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31", { search: EMP.child.empNo });
    expect(byNo.rows.map((r) => r.employmentId)).toEqual([EMP.child.employmentId]);
    const byName = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31", { search: "GRAND" });
    expect(byName.rows.map((r) => r.employmentId)).toEqual([EMP.grand.employmentId]);
    const page = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31", { limit: 2, offset: 2 });
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it("the detail check: one employment comes back only when it is in one of the departments", async () => {
    const inside = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31", { employmentId: EMP.grand.employmentId, limit: 1 });
    expect(inside.rows).toHaveLength(1);
    const outside = await repo.listPeople(CAMPUS, [ROOT, CHILD, GRAND], "2027-03-01", "2027-03-31", { employmentId: EMP.other.employmentId, limit: 1 });
    expect(outside.rows).toEqual([]);
  });

  it("no departments, no people; another campus, no people", async () => {
    expect(await repo.listPeople(CAMPUS, [], "2027-03-01", "2027-03-31")).toEqual({ rows: [], total: 0 });
    expect((await repo.listPeople(CAMPUS + 9999, [ROOT], "2027-03-01", "2027-03-31")).rows).toEqual([]);
  });
});

describe("batch reads for a page of people", () => {
  it("listPunchesForMany returns matched punches of the people asked for, grouped by employment id, and nobody else's", async () => {
    await db.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status) VALUES (?, ?, 'X', ?, '2027-03-03 03:30:00.000', 'MATCHED'), (?, ?, 'X', ?, '2027-03-03 03:31:00.000', 'MATCHED'), (?, ?, 'X', ?, '2027-03-03 03:32:00.000', 'BAD_TIME')",
      [CAMPUS, 70_000_000 + Math.floor(Math.random() * 900_000), EMP.root.employmentId, CAMPUS, 71_000_000 + Math.floor(Math.random() * 900_000), EMP.other.employmentId, CAMPUS, 72_000_000 + Math.floor(Math.random() * 900_000), EMP.root.employmentId]);
    const list = await punchRepo.listPunchesForMany([EMP.root.employmentId], "2027-03-02 00:00:00.000", "2027-03-05 00:00:00.000");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ employmentId: EMP.root.employmentId });
    expect(await punchRepo.listPunchesForMany([], "2027-03-02 00:00:00.000", "2027-03-05 00:00:00.000")).toEqual([]);
  });

  it("listPublishedDaysForMany returns the published days of each person and leaves out a draft period", async () => {
    const [s] = await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [CAMPUS, unique("TS").slice(0, 18), unique("Team shift")]);
    const [published] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'PUBLISHED')", [CAMPUS, ROOT]);
    const [draft] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'DRAFT')", [CAMPUS, CHILD]);
    const entry = (period, person, department, date) => db.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [CAMPUS, period, person.employmentId, person.term, department, ORG, date, s.insertId]);
    await entry(published.insertId, EMP.root, ROOT, "2027-03-03");
    await entry(draft.insertId, EMP.child, CHILD, "2027-03-03");
    const days = await rosterRepo.listPublishedDaysForMany([EMP.root.employmentId, EMP.child.employmentId], "2027-03-01", "2027-03-31");
    expect(days.map((d) => [d.employmentId, d.date])).toEqual([[EMP.root.employmentId, "2027-03-03"]]);
    expect(await rosterRepo.listPublishedDaysForMany([], "2027-03-01", "2027-03-31")).toEqual([]);
  });
});
