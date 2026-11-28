import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as roomRepository from "@/features/room/repositories/roomRepository";
import * as buildingRepository from "@/features/building/repositories/buildingRepository";
import * as floorRepository from "@/features/floor/repositories/floorRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const code = (prefix) => unique(prefix).slice(0, 28);
const base = async () => {
  const buildingId = await buildingRepository.insertBuilding({ campusId: CAMPUS, code: code("T_B"), name: unique("Bld"), createdBy: null });
  return { parentId: await floorRepository.insertFloor({ parentId: buildingId, code: code("T_F"), name: unique("Flr"), levelNumber: 0, createdBy: null }) };
};

// The repository's SQL against the real schema (migration 0026), and the rights it granted.
describe("roomRepository on MySQL", () => {
  it("round-trips name and the active flag", async () => {
    const b = await base();
    const id = await roomRepository.insertRoom({ ...b, code: code("T_A"), name: "Alpha",  createdBy: null });
    expect(await roomRepository.getRoom(id)).toMatchObject({ name: "Alpha", is_active: 1 });
    await roomRepository.updateRoom(id, { name: "Alpha2",  isActive: false, updatedBy: null });
    expect(await roomRepository.getRoom(id)).toMatchObject({ name: "Alpha2", is_active: 0 });
  });

  it("the code is unique within its place (a duplicate is ER_DUP_ENTRY)", async () => {
    const b = await base();
    const dup = code("T_DUP");
    await roomRepository.insertRoom({ ...b, code: dup, name: "One",  createdBy: null });
    await expect(roomRepository.insertRoom({ ...b, code: dup, name: "Two",  createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("the name is unique within its place, and findByName finds it", async () => {
    const b = await base();
    const name = unique("Named");
    const id = await roomRepository.insertRoom({ ...b, code: code("T_N"), name,  createdBy: null });
    await expect(roomRepository.insertRoom({ ...b, code: code("T_N2"), name,  createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(Number((await roomRepository.findByName(b.parentId, name)).id)).toBe(id);
    expect(await roomRepository.findByName(b.parentId, `${name}-none`)).toBeNull();
  });

  it("lists the campus's rooms and nothing for another campus", async () => {
    const b = await base();
    const id = await roomRepository.insertRoom({ ...b, code: code("T_L"), name: unique("Listed"),  createdBy: null });
    const rows = await roomRepository.listRooms(CAMPUS);
    expect(rows.some((r) => Number(r.id) === id)).toBe(true);
    expect(await roomRepository.listRooms(CAMPUS + 1000)).toEqual([]);
  });

  it("lists the active floors of the campus, and a new floor is among them", async () => {
    const b = await base();
    const options = await roomRepository.listFloors(CAMPUS);
    expect(options.some((o) => Number(o.id) === b.parentId)).toBe(true);
    expect(await roomRepository.getFloor(b.parentId)).toMatchObject({ is_active: 1 });
  });

  it("migration 0026 gave the Viewer Access + View and the administrators all four", async () => {
    const held = async (roleCode) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'ROOM.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };
    expect(await held("VIEWER")).toEqual(["ROOM.ACCESS", "ROOM.VIEW"]);
    expect(await held("ADMIN")).toEqual(["ROOM.ACCESS", "ROOM.ADD", "ROOM.EDIT", "ROOM.VIEW"]);
    expect(await held("SUPER_ADMIN")).toEqual(["ROOM.ACCESS", "ROOM.ADD", "ROOM.EDIT", "ROOM.VIEW"]);
  });
});
