import { afterAll, describe, expect, it } from "vitest";
import * as departmentRepository from "@/features/department/repositories/departmentRepository";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";
import { beforeAll } from "vitest";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const orgId = async () => Number((await one("SELECT id FROM organizations ORDER BY id LIMIT 1")).id);
const code = (prefix) => unique(prefix).slice(0, 28);
let CAMPUS;
const ALL = { sql: "1 = 1", params: [] };
const COLUMNS = { organization: "d.organization_id", department: "d.id" };
const scope = (patch) => ({ all: false, organizationIds: [], departmentIds: [], self: false, ...patch });

// The repository's SQL against the real schema, including the columns migration 0021 added.
describe("departmentRepository on MySQL", () => {
  it("round-trips description, cost centre, head and the active flag", async () => {
    const organizationId = await orgId();
    const headId = await createUserWithRole({ roleCode: "VIEWER" });
    const deptCode = code("DR_A");
    const id = await departmentRepository.insertDepartment({ organizationId, code: deptCode, name: "Dept A", description: "d", costCentre: "CC1", headUserId: headId, createdBy: null });
    const row = await departmentRepository.getDepartment(id);
    expect(row).toMatchObject({ code: deptCode, description: "d", cost_centre: "CC1", is_active: 1, parent_department_id: null });
    expect(Number(row.head_user_id)).toBe(headId);

    await departmentRepository.updateDepartment(id, { name: "Dept A2", description: null, costCentre: null, parentDepartmentId: null, headUserId: null, isActive: false, updatedBy: null });
    expect(await departmentRepository.getDepartment(id)).toMatchObject({ name: "Dept A2", description: null, cost_centre: null, head_user_id: null, is_active: 0 });
  });

  it("the code is unique per organization (a duplicate is ER_DUP_ENTRY)", async () => {
    const organizationId = await orgId();
    const dupCode = code("DR_DUP");
    await departmentRepository.insertDepartment({ organizationId, code: dupCode, name: "One", createdBy: null });
    await expect(departmentRepository.insertDepartment({ organizationId, code: dupCode, name: "Two", createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("counts active children, walks up the parent chain and names the parent in the list", async () => {
    const organizationId = await orgId();
    const parent = await departmentRepository.insertDepartment({ organizationId, code: code("DR_P"), name: "Parent", createdBy: null });
    const child = await departmentRepository.insertDepartment({ organizationId, code: code("DR_C"), name: "Child", parentDepartmentId: parent, createdBy: null });
    expect(await departmentRepository.countActiveChildren(parent)).toBe(1);
    expect(await departmentRepository.getParentId(child)).toBe(parent);
    expect(await departmentRepository.getParentId(parent)).toBeNull();
    const rows = await departmentRepository.listDepartments(ALL, CAMPUS);
    expect(rows.find((r) => Number(r.id) === child)).toMatchObject({ parent_name: "Parent" });
    expect(Number(rows.find((r) => Number(r.id) === parent).active_child_count)).toBe(1);
  });

  it("a scope WHERE limits the list in SQL", async () => {
    const organizationId = await orgId();
    const id = await departmentRepository.insertDepartment({ organizationId, code: code("DR_S"), name: "Scoped", createdBy: null });
    expect(await departmentRepository.listDepartments(scopeSql(scope({}), COLUMNS), CAMPUS)).toEqual([]);
    const rows = await departmentRepository.listDepartments(scopeSql(scope({ departmentIds: [id] }), COLUMNS), CAMPUS);
    expect(rows.map((r) => Number(r.id))).toEqual([id]);
  });

  it("lists the organizations and only active users as head candidates", async () => {
    expect((await departmentRepository.listOrganizations(CAMPUS)).length).toBeGreaterThanOrEqual(1);
    const disabled = await createUserWithRole({ roleCode: "VIEWER", status: "DISABLED" });
    const candidates = await departmentRepository.listHeadCandidates();
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0]).toHaveProperty("display_name");
    expect(candidates.some((u) => Number(u.id) === disabled)).toBe(false);
  });

  it("migration 0021 gave the Viewer Access + View and the administrators all four", async () => {
    const held = async (roleCode) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'DEPARTMENT.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };
    expect(await held("VIEWER")).toEqual(["DEPARTMENT.ACCESS", "DEPARTMENT.VIEW"]);
    expect(await held("ADMIN")).toEqual(["DEPARTMENT.ACCESS", "DEPARTMENT.ADD", "DEPARTMENT.EDIT", "DEPARTMENT.VIEW"]);
    expect(await held("SUPER_ADMIN")).toEqual(["DEPARTMENT.ACCESS", "DEPARTMENT.ADD", "DEPARTMENT.EDIT", "DEPARTMENT.VIEW"]);
  });
});
