import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

const { leaveFollowUpAccess } = await import("@/features/leave-application/services/leaveFollowUpAccess");

// Who sees which departments on the leave follow-up screens, against a real MySQL: HR by the scope of HR.LEAVE.VIEW (campus-wide, one department and below),
// a head of department by the head records, nobody else. Departments of this file only; assertions look for them by id.
let CAMPUS;
let ORG;
let OTHER_ORG;
let ROOT;
let CHILD;
let SIBLING;
let FOREIGN;
const NOW = Date.parse("2027-03-20T06:30:00Z");

const dept = async (org, name, parent = null) =>
  Number((await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name, is_active) VALUES (?, ?, ?, ?, 1)", [org, parent, unique("FA").slice(0, 28), unique(name)]))[0].insertId);
const newUser = async (label) => Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, ?, 'x', 'ACTIVE')", [unique(label).toLowerCase(), label]))[0].insertId);
const headRow = (department, userId, { from = "2027-01-01", to = null } = {}) =>
  db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, effective_to, is_active) VALUES (?, 'HEAD', ?, ?, ?, 1)", [department, userId, from, to]);
async function departmentHr(departmentId) {
  const roleId = Number((await db.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [unique("FA").slice(0, 38), unique("Follow-up access HR")]))[0].insertId);
  for (const code of ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "CAMPUS.ACCESS"]) await db.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, code]);
  const userId = await newUser("it_followup_access_hr");
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'DEPARTMENT', ?)", [userId, roleId, CAMPUS, departmentId]);
  return actorFor(userId, CAMPUS);
}
const idsOf = (visible) => visible.ordered.map((d) => d.id);

beforeAll(async () => {
  CAMPUS = await campusId();
  const orgs = (await db.execute("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]))[0];
  ORG = Number(orgs[0].id);
  OTHER_ORG = Number(orgs[1].id);
  ROOT = await dept(ORG, "Access root");
  CHILD = await dept(ORG, "Access child", ROOT);
  SIBLING = await dept(ORG, "Access sibling");
  FOREIGN = await dept(OTHER_ORG, "Access foreign root");
});
afterAll(closePool);

describe("HR", () => {
  it("campus-wide HR sees every department, with the organization picker", async () => {
    const admin = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
    const visible = await leaveFollowUpAccess.visibleFor(admin, { nowMs: NOW });
    expect(visible).toMatchObject({ mode: "HR", withOrganizations: true });
    for (const id of [ROOT, CHILD, SIBLING, FOREIGN]) expect(idsOf(visible)).toContain(id);
  });

  it("HR with a department scope sees that department and the ones below it, and nothing else", async () => {
    const visible = await leaveFollowUpAccess.visibleFor(await departmentHr(ROOT), { nowMs: NOW });
    expect(visible.mode).toBe("HR");
    expect(idsOf(visible).sort((a, b) => a - b)).toEqual([ROOT, CHILD].sort((a, b) => a - b));
    expect(idsOf(visible)).not.toContain(SIBLING);
    expect(idsOf(visible)).not.toContain(FOREIGN);
  });
});

describe("heads of department", () => {
  it("a head sees the department they head and the ones below it, but not a sibling or another organization", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    await headRow(ROOT, userId);
    const visible = await leaveFollowUpAccess.visibleFor(await actorFor(userId, CAMPUS), { nowMs: NOW });
    expect(visible).toMatchObject({ mode: "HEAD", withOrganizations: false });
    expect(idsOf(visible).sort((a, b) => a - b)).toEqual([ROOT, CHILD].sort((a, b) => a - b));
    expect([...visible.topIds]).toEqual([ROOT]);
  });

  it("a head record that has ended no longer makes someone a head", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    await headRow(SIBLING, userId, { from: "2026-01-01", to: "2027-03-01" });
    await expect(leaveFollowUpAccess.visibleFor(await actorFor(userId, CAMPUS), { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("someone who is neither HR nor a head is refused", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    await expect(leaveFollowUpAccess.visibleFor(await actorFor(userId, CAMPUS), { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("an HR user who also heads a department gets the HR view (the wider one)", async () => {
    const hr = await departmentHr(CHILD);
    await headRow(SIBLING, hr.id);
    const visible = await leaveFollowUpAccess.visibleFor(hr, { nowMs: NOW });
    expect(visible.mode).toBe("HR");
    expect(idsOf(visible)).toEqual([CHILD]);
  });
});
