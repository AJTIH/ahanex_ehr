import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as organizationRepository from "@/features/organization/repositories/organizationRepository";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";
import { campusId, closePool, one } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const ALL = { sql: "1 = 1", params: [] };
const scope = (patch) => ({ all: false, organizationIds: [], departmentIds: [], self: false, ...patch });
const firstOrg = async () => Number((await one("SELECT id FROM organizations ORDER BY id LIMIT 1")).id);

// The repository's SQL against the real schema, and the rights migration 0025 granted.
describe("organizationRepository on MySQL", () => {
  it("lists the campus's organizations, and a scope WHERE limits the list in SQL", async () => {
    const id = await firstOrg();
    const rows = await organizationRepository.listOrganizations(ALL, CAMPUS);
    expect(rows.some((r) => Number(r.id) === id)).toBe(true);
    expect(await organizationRepository.listOrganizations(scopeSql(scope({}), { organization: "o.id" }), CAMPUS)).toEqual([]);
    const own = await organizationRepository.listOrganizations(scopeSql(scope({ organizationIds: [id] }), { organization: "o.id" }), CAMPUS);
    expect(own.map((r) => Number(r.id))).toEqual([id]);
    expect(await organizationRepository.listOrganizations(ALL, CAMPUS + 1000)).toEqual([]);
  });

  it("finds an organization by name within the campus", async () => {
    const o = await organizationRepository.getOrganization(await firstOrg());
    expect(Number((await organizationRepository.findOrganizationByName(CAMPUS, o.name)).id)).toBe(Number(o.id));
    expect(await organizationRepository.findOrganizationByName(CAMPUS, `${o.name}-none`)).toBeNull();
  });

  it("round-trips name and the active flag, then restores them", async () => {
    const id = await firstOrg();
    const before = await organizationRepository.getOrganization(id);
    await organizationRepository.updateOrganization(id, { name: "Renamed", isActive: false, updatedBy: null });
    expect(await organizationRepository.getOrganization(id)).toMatchObject({ name: "Renamed", is_active: 0 });
    await organizationRepository.updateOrganization(id, { name: before.name, isActive: Boolean(Number(before.is_active)), updatedBy: null });
    expect(await organizationRepository.getOrganization(id)).toMatchObject({ name: before.name });
  });

  it("counts the active departments and designations that depend on an organization", async () => {
    const counts = await organizationRepository.countActiveDependents(await firstOrg());
    expect(counts.departments).toBeGreaterThanOrEqual(0);
    expect(counts.designations).toBeGreaterThanOrEqual(0);
  });

  it("reads the campus and updates its name, time zone, GSTIN and state code (migration 0148), then restores them", async () => {
    const before = await organizationRepository.getCampus(CAMPUS);
    expect(before).toMatchObject({ timezone: expect.any(String) });
    await organizationRepository.updateCampus(CAMPUS, { name: "Temp Campus", timezone: "Asia/Dubai", gstin: "32AABCU9603R1ZM", stateCode: "32", updatedBy: null });
    expect(await organizationRepository.getCampus(CAMPUS)).toMatchObject({ name: "Temp Campus", timezone: "Asia/Dubai", gstin: "32AABCU9603R1ZM", state_code: "32" });
    await organizationRepository.updateCampus(CAMPUS, { name: before.name, timezone: before.timezone, gstin: before.gstin, stateCode: before.state_code, updatedBy: null });
    expect(await organizationRepository.getCampus(CAMPUS)).toMatchObject({ name: before.name, gstin: before.gstin, state_code: before.state_code });
  });

  it("migration 0025 gave the Viewer Access + View and the administrators all three", async () => {
    const held = async (roleCode, like) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE ? ORDER BY p.code`,
        [roleCode, like],
      );
      return rows.map((r) => r.code);
    };
    for (const prefix of ["ORGANIZATION", "CAMPUS\\_PROFILE"]) {
      const name = prefix.replace("\\", "");
      expect(await held("VIEWER", `${prefix}.%`)).toEqual([`${name}.ACCESS`, `${name}.VIEW`]);
      expect(await held("ADMIN", `${prefix}.%`)).toEqual([`${name}.ACCESS`, `${name}.EDIT`, `${name}.VIEW`]);
      expect(await held("SUPER_ADMIN", `${prefix}.%`)).toEqual([`${name}.ACCESS`, `${name}.EDIT`, `${name}.VIEW`]);
    }
  });
});
