import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/attendance/repositories/teamAttendanceRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// Migration 0078 against a real MySQL.
describe("migration 0078 - the Attendance report rights", () => {
  it("creates the menu right and the data right once, in the HR module", async () => {
    const [rows] = await db.execute("SELECT code, module FROM permissions WHERE code IN ('HR.ATTENDREPORT.ACCESS', 'HR.ATTENDREPORT.VIEW') ORDER BY code");
    expect(rows).toEqual([{ code: "HR.ATTENDREPORT.ACCESS", module: "HR" }, { code: "HR.ATTENDREPORT.VIEW", module: "HR" }]);
  });

  it("gives both to the administrators and the HR roles, and to no other seeded role", async () => {
    const [rows] = await db.execute(
      "SELECT r.code, COUNT(*) AS n FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN ('HR.ATTENDREPORT.ACCESS', 'HR.ATTENDREPORT.VIEW') GROUP BY r.code ORDER BY r.code",
    );
    const byRole = Object.fromEntries(rows.map((r) => [r.code, Number(r.n)]));
    for (const role of ["ADMIN", "HR_MANAGER", "HR_STAFF", "SUPER_ADMIN"]) expect(byRole[role], role).toBe(2);
    expect(byRole.ROSTER_HEAD).toBeUndefined();
    expect(byRole.ROSTER_INCHARGE).toBeUndefined();
    expect(byRole.VIEWER).toBeUndefined();
  });
});

// listScopedDepartments: what each kind of data scope covers.
describe("teamAttendanceRepository.listScopedDepartments", () => {
  let CAMPUS;
  let ORG_A;
  let ORG_B;
  let A_ROOT;
  let A_CHILD;
  let A_OTHER;
  let B_ROOT;
  let A_INACTIVE;
  const dept = async (org, name, { parent = null, active = 1 } = {}) =>
    Number((await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name, is_active) VALUES (?, ?, ?, ?, ?)", [org, parent, unique("SD").slice(0, 28), unique(name), active]))[0].insertId);
  const ids = (rows) => rows.map((r) => r.id);

  beforeAll(async () => {
    CAMPUS = await campusId();
    const orgs = (await db.execute("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]))[0];
    ORG_A = Number(orgs[0].id);
    ORG_B = Number(orgs[1].id);
    A_ROOT = await dept(ORG_A, "Scoped root");
    A_CHILD = await dept(ORG_A, "Scoped child", { parent: A_ROOT });
    A_OTHER = await dept(ORG_A, "Scoped other");
    A_INACTIVE = await dept(ORG_A, "Scoped inactive", { parent: A_ROOT, active: 0 });
    B_ROOT = await dept(ORG_B, "Scoped B root");
  });

  it("a campus-wide scope covers every active department of the campus, with its organization", async () => {
    const rows = await repo.listScopedDepartments(CAMPUS, { all: true, organizationIds: [], departmentIds: [], self: false });
    for (const id of [A_ROOT, A_CHILD, A_OTHER, B_ROOT]) expect(ids(rows), String(id)).toContain(id);
    expect(ids(rows)).not.toContain(A_INACTIVE);
    expect(rows.find((r) => r.id === B_ROOT)).toMatchObject({ organizationId: ORG_B });
    expect(rows.find((r) => r.id === A_CHILD)).toMatchObject({ parentId: A_ROOT });
  });

  it("an organization scope covers the departments of that organization only", async () => {
    const rows = await repo.listScopedDepartments(CAMPUS, { all: false, organizationIds: [ORG_A], departmentIds: [], self: false });
    expect(ids(rows)).toEqual(expect.arrayContaining([A_ROOT, A_CHILD, A_OTHER]));
    expect(ids(rows)).not.toContain(B_ROOT);
    expect(rows.every((r) => r.organizationId === ORG_A)).toBe(true);
  });

  it("a department scope covers the department and everything below it, not its siblings", async () => {
    const rows = await repo.listScopedDepartments(CAMPUS, { all: false, organizationIds: [], departmentIds: [A_ROOT], self: false });
    expect(ids(rows).sort((a, b) => a - b)).toEqual([A_ROOT, A_CHILD].sort((a, b) => a - b));
  });

  it("an organization scope and a department scope together give the union, each department once", async () => {
    const rows = await repo.listScopedDepartments(CAMPUS, { all: false, organizationIds: [ORG_A], departmentIds: [B_ROOT, A_ROOT], self: false });
    expect(ids(rows)).toEqual(expect.arrayContaining([A_ROOT, A_CHILD, A_OTHER, B_ROOT]));
    expect(new Set(ids(rows)).size).toBe(ids(rows).length);
  });

  it("a scope with nothing in it covers nothing, and another campus covers nothing", async () => {
    expect(await repo.listScopedDepartments(CAMPUS, { all: false, organizationIds: [], departmentIds: [], self: true })).toEqual([]);
    expect(await repo.listScopedDepartments(CAMPUS + 9999, { all: true, organizationIds: [], departmentIds: [], self: false })).toEqual([]);
  });
});
