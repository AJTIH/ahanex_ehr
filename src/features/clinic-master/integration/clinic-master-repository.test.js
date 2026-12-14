import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

// The code column is VARCHAR(10) and takes letters and digits only, so the shared unique() is too long for it.
let counter = 0;
const code = () => `T${(process.pid % 1296).toString(36)}${Date.now().toString(36).slice(-4)}${(++counter).toString(36)}`.toUpperCase().slice(0, 10);

// The repository's SQL against the real schema (migration 0086), once for each table.
describe.each(Object.values(CLINIC_MASTERS))("clinicMasterRepository on MySQL — $key ($table)", (master) => {
  it("round-trips code, name and the active flag", async () => {
    const first = code();
    const name = unique("Alpha");
    const id = await clinicMasterRepository.insertRow(master, { campusId: CAMPUS, createdBy: null, code: first, name, choice: master.choice?.default });
    expect(await clinicMasterRepository.getRow(master, id)).toMatchObject({ code: first, name, is_active: 1 });
    await clinicMasterRepository.updateRow(master, id, { code: first, name: `${name}2`, choice: master.choice?.default, isActive: false, updatedBy: null });
    expect(await clinicMasterRepository.getRow(master, id)).toMatchObject({ name: `${name}2`, is_active: 0 });
  });

  it("finds a row by code and by name within the campus", async () => {
    const first = code();
    const name = unique("Beta");
    const id = await clinicMasterRepository.insertRow(master, { campusId: CAMPUS, createdBy: null, code: first, name, choice: master.choice?.default });
    expect(Number((await clinicMasterRepository.findByCode(master, CAMPUS, first)).id)).toBe(Number(id));
    expect(Number((await clinicMasterRepository.findByName(master, CAMPUS, name)).id)).toBe(Number(id));
  });
});

describe("the seeded lists (database/seeds/clinic-masters.js)", () => {
  const codes = async (master) => (await clinicMasterRepository.listRows(master, CAMPUS)).map((r) => r.code);

  it("has the starting patient categories", async () => {
    expect(await codes(CLINIC_MASTERS["patient-categories"])).toEqual(expect.arrayContaining(["GENERAL", "SENIOR", "STAFF", "INSURED"]));
  });

  it("has the starting relationships", async () => {
    expect(await codes(CLINIC_MASTERS.relationships)).toEqual(expect.arrayContaining(["SPOUSE", "PARENT", "CHILD", "SIBLING", "FRIEND", "OTHER"]));
  });
});
