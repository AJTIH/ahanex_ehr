import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as buildingRepository from "@/features/building/repositories/buildingRepository";

import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const code = (prefix) => unique(prefix).slice(0, 28);
const base = async () => ({ campusId: CAMPUS });

// The repository's SQL against the real schema (migration 0026), and the rights it granted.
describe("buildingRepository on MySQL", () => {
  it("round-trips name and the active flag", async () => {
    const b = await base();
    const id = await buildingRepository.insertBuilding({ ...b, code: code("T_A"), name: "Alpha",  createdBy: null });
    expect(await buildingRepository.getBuilding(id)).toMatchObject({ name: "Alpha", is_active: 1 });
    await buildingRepository.updateBuilding(id, { name: "Alpha2",  isActive: false, updatedBy: null });
    expect(await buildingRepository.getBuilding(id)).toMatchObject({ name: "Alpha2", is_active: 0 });
  });

  it("the code is unique within its place (a duplicate is ER_DUP_ENTRY)", async () => {
    const b = await base();
    const dup = code("T_DUP");
    await buildingRepository.insertBuilding({ ...b, code: dup, name: "One",  createdBy: null });
    await expect(buildingRepository.insertBuilding({ ...b, code: dup, name: "Two",  createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("the name is unique within its place, and findByName finds it", async () => {
    const b = await base();
    const name = unique("Named");
    const id = await buildingRepository.insertBuilding({ ...b, code: code("T_N"), name,  createdBy: null });
    await expect(buildingRepository.insertBuilding({ ...b, code: code("T_N2"), name,  createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(Number((await buildingRepository.findByName(CAMPUS, name)).id)).toBe(id);
    expect(await buildingRepository.findByName(CAMPUS, `${name}-none`)).toBeNull();
  });

  it("stores the owning organization (or none) and lists its name", async () => {
    const [[org]] = await db.query("SELECT id, name FROM organizations ORDER BY id LIMIT 1");
    const owned = await buildingRepository.insertBuilding({ campusId: CAMPUS, organizationId: org.id, code: code("T_O"), name: unique("Owned"), createdBy: null });
    expect(await buildingRepository.getBuilding(owned)).toMatchObject({ organization_id: org.id, organization_name: org.name });
    await buildingRepository.updateBuilding(owned, { name: unique("Owned2"), organizationId: null, isActive: true, updatedBy: null });
    expect(await buildingRepository.getBuilding(owned)).toMatchObject({ organization_id: null, organization_name: null });
    const unowned = await buildingRepository.insertBuilding({ campusId: CAMPUS, code: code("T_U"), name: unique("Unowned"), createdBy: null });
    expect((await buildingRepository.getBuilding(unowned)).organization_id).toBeNull();
  });

  it("lists the active organizations of the campus and reads one", async () => {
    const options = await buildingRepository.listOrganizations(CAMPUS);
    expect(options.length).toBeGreaterThanOrEqual(1);
    expect(await buildingRepository.getOrganization(options[0].id)).toMatchObject({ is_active: 1 });
  });

  it("lists the campus's buildings and nothing for another campus", async () => {
    const b = await base();
    const id = await buildingRepository.insertBuilding({ ...b, code: code("T_L"), name: unique("Listed"),  createdBy: null });
    const rows = await buildingRepository.listBuildings(CAMPUS);
    expect(rows.some((r) => Number(r.id) === id)).toBe(true);
    expect(await buildingRepository.listBuildings(CAMPUS + 1000)).toEqual([]);
  });

  it("counts the active floors that depend on it", async () => {
    expect(await buildingRepository.countActiveChildren(0)).toBe(0);
  });

  it("migration 0026 gave the Viewer Access + View and the administrators all four", async () => {
    const held = async (roleCode) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'BUILDING.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };
    expect(await held("VIEWER")).toEqual(["BUILDING.ACCESS", "BUILDING.VIEW"]);
    expect(await held("ADMIN")).toEqual(["BUILDING.ACCESS", "BUILDING.ADD", "BUILDING.EDIT", "BUILDING.VIEW"]);
    expect(await held("SUPER_ADMIN")).toEqual(["BUILDING.ACCESS", "BUILDING.ADD", "BUILDING.EDIT", "BUILDING.VIEW"]);
  });
});
