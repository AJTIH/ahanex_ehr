import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/hr-master/repositories/hrMasterRepository";
import { HR_MASTERS } from "@/features/hr-master/constants/hr-masters";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const base = () => ({ campusId: CAMPUS, createdBy: null });
async function makeChain() {
  const nationalityId = await repo.insertRow(HR_MASTERS.nationalities, { ...base(), name: unique("Country") });
  const stateId = await repo.insertRow(HR_MASTERS.states, { ...base(), name: unique("State"), parentId: nationalityId });
  const districtId = await repo.insertRow(HR_MASTERS.districts, { ...base(), name: unique("District"), parentId: stateId });
  return { nationalityId, stateId, districtId };
}

// The repository's SQL against the real schema (migration 0042).
describe("hrMasterRepository on MySQL", () => {
  it("round-trips a flat row: name, active flag, no parent", async () => {
    const name = unique("Faith");
    const id = await repo.insertRow(HR_MASTERS.religions, { ...base(), name });
    expect(await repo.getRow(HR_MASTERS.religions, id)).toMatchObject({ name, parent_id: null, parent_name: null, extra: null, is_active: 1 });
    await repo.updateRow(HR_MASTERS.religions, id, { name: `${name}2`, isActive: false, updatedBy: null });
    expect(await repo.getRow(HR_MASTERS.religions, id)).toMatchObject({ name: `${name}2`, is_active: 0 });
  });

  it("round-trips a child row with its parent name and the PIN code, and can clear the PIN", async () => {
    const { districtId } = await makeChain();
    const name = unique("Place");
    const id = await repo.insertRow(HR_MASTERS.localities, { ...base(), name, parentId: districtId, extra: "682001" });
    const stored = await repo.getRow(HR_MASTERS.localities, id);
    expect(stored).toMatchObject({ name, extra: "682001" });
    expect(Number(stored.parent_id)).toBe(districtId);
    expect(stored.parent_name).toBeTruthy();
    await repo.updateRow(HR_MASTERS.localities, id, { name, parentId: districtId, extra: null, isActive: true, updatedBy: null });
    expect((await repo.getRow(HR_MASTERS.localities, id)).extra).toBeNull();
  });

  it("finds a name ignoring case, inside its parent only", async () => {
    const { districtId, stateId } = await makeChain();
    const name = unique("Place");
    await repo.insertRow(HR_MASTERS.localities, { ...base(), name, parentId: districtId });
    expect(await repo.findByName(HR_MASTERS.localities, CAMPUS, name.toLowerCase(), districtId)).toBeTruthy();
    const otherDistrict = await repo.insertRow(HR_MASTERS.districts, { ...base(), name: unique("District"), parentId: stateId });
    expect(await repo.findByName(HR_MASTERS.localities, CAMPUS, name, otherDistrict)).toBeNull();
    // Spaces and punctuation do not make a different name ("B.A" = "BA", "Kannan  Kara" = "Kannan Kara").
    const dotted = `${unique("Dotted")}.X`;
    await repo.insertRow(HR_MASTERS.localities, { ...base(), name: dotted, parentId: districtId });
    expect(await repo.findByName(HR_MASTERS.localities, CAMPUS, dotted.replace(".", ""), districtId)).toBeTruthy();
    expect(await repo.findByName(HR_MASTERS.localities, CAMPUS, dotted.replace("_", "  "), districtId)).toBeTruthy();
    const flat = unique("Faith");
    await repo.insertRow(HR_MASTERS.religions, { ...base(), name: flat });
    expect(await repo.findByName(HR_MASTERS.religions, CAMPUS, flat.toLowerCase(), null)).toBeTruthy();
  });

  it("counts only the active children of a parent", async () => {
    const { stateId, districtId } = await makeChain();
    expect(await repo.countActiveChildren(HR_MASTERS.states, stateId)).toBe(1);
    const second = await repo.insertRow(HR_MASTERS.districts, { ...base(), name: unique("District"), parentId: stateId });
    expect(await repo.countActiveChildren(HR_MASTERS.states, stateId)).toBe(2);
    for (const id of [districtId, second]) await repo.updateRow(HR_MASTERS.districts, id, { name: (await repo.getRow(HR_MASTERS.districts, id)).name, parentId: stateId, isActive: false, updatedBy: null });
    expect(await repo.countActiveChildren(HR_MASTERS.states, stateId)).toBe(0);
    expect(await repo.countActiveChildren(HR_MASTERS.religions, 1)).toBe(0); // a list with no child lists
  });

  it("lists parent options of the campus, and none for a list without a parent", async () => {
    const { stateId } = await makeChain();
    const options = await repo.listParentOptions(HR_MASTERS.districts, CAMPUS);
    expect(options.map((o) => Number(o.id))).toContain(stateId);
    expect(await repo.listParentOptions(HR_MASTERS.religions, CAMPUS)).toEqual([]);
  });

  it("returns more than 1,000 rows of one list (the long localities list is not cut at 1,000)", async () => {
    const { districtId } = await makeChain();
    const prefix = unique("Bulk");
    const values = Array.from({ length: 1100 }, (_, i) => [CAMPUS, districtId, `${prefix}_${i}`]);
    await db.query("INSERT INTO localities (campus_id, district_id, name) VALUES ?", [values]);
    const rows = await repo.listRows(HR_MASTERS.localities, CAMPUS);
    expect(rows.filter((row) => row.name.startsWith(prefix))).toHaveLength(1100);
    expect(repo.LIST_LIMIT).toBeGreaterThanOrEqual(5000);
  });
  it("listActiveRows returns the active rows, plus the named inactive ones of the same campus only", async () => {
    const active = await repo.insertRow(HR_MASTERS.religions, { ...base(), name: unique("Faith") });
    const stored = await repo.insertRow(HR_MASTERS.religions, { ...base(), name: unique("Faith") });
    const other = await repo.insertRow(HR_MASTERS.religions, { ...base(), name: unique("Faith") });
    for (const id of [stored, other]) await repo.updateRow(HR_MASTERS.religions, id, { name: (await repo.getRow(HR_MASTERS.religions, id)).name, isActive: false, updatedBy: null });
    const idsOf = (rows) => rows.map((row) => Number(row.id));
    expect(idsOf(await repo.listActiveRows(HR_MASTERS.religions, CAMPUS))).not.toContain(stored);
    const withStored = await repo.listActiveRows(HR_MASTERS.religions, CAMPUS, [stored]);
    expect(idsOf(withStored)).toEqual(expect.arrayContaining([active, stored]));
    expect(idsOf(withStored)).not.toContain(other);
    // Another campus: even a named id returns nothing from this campus's query.
    expect(idsOf(await repo.listActiveRows(HR_MASTERS.religions, CAMPUS + 999999, [stored]))).not.toContain(stored);
  });
});
