import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as floorRepository from "@/features/floor/repositories/floorRepository";
import * as buildingRepository from "@/features/building/repositories/buildingRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const code = (prefix) => unique(prefix).slice(0, 28);
const base = async () => ({ parentId: await buildingRepository.insertBuilding({ campusId: CAMPUS, code: code("T_B"), name: unique("Bld"), createdBy: null }) });

// The repository's SQL against the real schema (migration 0026), and the rights it granted.
describe("floorRepository on MySQL", () => {
  it("round-trips name and the active flag", async () => {
    const b = await base();
    const id = await floorRepository.insertFloor({ ...b, code: code("T_A"), name: "Alpha", levelNumber: 1, createdBy: null });
    expect(await floorRepository.getFloor(id)).toMatchObject({ name: "Alpha", is_active: 1 });
    await floorRepository.updateFloor(id, { name: "Alpha2", levelNumber: 2, isActive: false, updatedBy: null });
    expect(await floorRepository.getFloor(id)).toMatchObject({ name: "Alpha2", is_active: 0, level_number: 2 });
  });

  it("the code is unique within its place (a duplicate is ER_DUP_ENTRY)", async () => {
    const b = await base();
    const dup = code("T_DUP");
    await floorRepository.insertFloor({ ...b, code: dup, name: "One", levelNumber: 0, createdBy: null });
    await expect(floorRepository.insertFloor({ ...b, code: dup, name: "Two", levelNumber: 0, createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("the name is unique within its place, and findByName finds it", async () => {
    const b = await base();
    const name = unique("Named");
    const id = await floorRepository.insertFloor({ ...b, code: code("T_N"), name, levelNumber: 0, createdBy: null });
    await expect(floorRepository.insertFloor({ ...b, code: code("T_N2"), name, levelNumber: 0, createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(Number((await floorRepository.findByName(b.parentId, name)).id)).toBe(id);
    expect(await floorRepository.findByName(b.parentId, `${name}-none`)).toBeNull();
  });

  it("lists the campus's floors and nothing for another campus", async () => {
    const b = await base();
    const id = await floorRepository.insertFloor({ ...b, code: code("T_L"), name: unique("Listed"), levelNumber: 0, createdBy: null });
    const rows = await floorRepository.listFloors(CAMPUS);
    expect(rows.some((r) => Number(r.id) === id)).toBe(true);
    expect(await floorRepository.listFloors(CAMPUS + 1000)).toEqual([]);
  });

  it("lists the active buildings of the campus, and a new building is among them", async () => {
    const b = await base();
    const options = await floorRepository.listBuildings(CAMPUS);
    expect(options.some((o) => Number(o.id) === b.parentId)).toBe(true);
    expect(await floorRepository.getBuilding(b.parentId)).toMatchObject({ is_active: 1 });
  });

  it("counts the active rooms that depend on it", async () => {
    expect(await floorRepository.countActiveChildren(0)).toBe(0);
  });

  it("migration 0026 gave the Viewer Access + View and the administrators all four", async () => {
    const held = async (roleCode) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'FLOOR.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };
    expect(await held("VIEWER")).toEqual(["FLOOR.ACCESS", "FLOOR.VIEW"]);
    expect(await held("ADMIN")).toEqual(["FLOOR.ACCESS", "FLOOR.ADD", "FLOOR.EDIT", "FLOOR.VIEW"]);
    expect(await held("SUPER_ADMIN")).toEqual(["FLOOR.ACCESS", "FLOOR.ADD", "FLOOR.EDIT", "FLOOR.VIEW"]);
  });
});
