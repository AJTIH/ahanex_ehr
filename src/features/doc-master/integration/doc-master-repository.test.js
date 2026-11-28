import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as docMasterRepository from "@/features/doc-master/repositories/docMasterRepository";
import { DOC_MASTERS } from "@/features/doc-master/constants/doc-masters";

import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

// The code column is VARCHAR(10) and takes letters and digits only, so the shared unique() is too long for it.
let counter = 0;
const code = () => `T${(process.pid % 1296).toString(36)}${Date.now().toString(36).slice(-4)}${(++counter).toString(36)}`.toUpperCase().slice(0, 10);
const base = () => ({ campusId: CAMPUS, createdBy: null });
const rawFlag = async (master, id) => {
  const [[row]] = await db.query(`SELECT ${master.flag.column} AS v FROM ${master.table} WHERE id = ?`, [id]);
  return Number(row.v);
};

// The repository's SQL against the real schema (migration 0029), once for each of the three tables.
describe.each(Object.values(DOC_MASTERS))("docMasterRepository on MySQL — $key ($table)", (master) => {
  it("round-trips code, name, the flag and the active flag", async () => {
    const first = code();
    const name = unique("Alpha");
    const id = await docMasterRepository.insertRow(master, { ...base(), code: first, name, flag: true });
    const stored = await docMasterRepository.getRow(master, id);
    expect(stored).toMatchObject({ code: first, name, is_active: 1 });
    expect(Number(stored.campus_id)).toBe(CAMPUS);
    // Trusts and companies have no switch: the flag is always read as 0.
    expect(Number(stored.flag)).toBe(master.flag ? 1 : 0);
    if (master.flag) expect(await rawFlag(master, id)).toBe(1);

    const second = code();
    await docMasterRepository.updateRow(master, id, { code: second, name: `${name}2`, flag: false, isActive: false, updatedBy: null });
    const changed = await docMasterRepository.getRow(master, id);
    expect(changed).toMatchObject({ code: second, name: `${name}2`, is_active: 0 });
    expect(Number(changed.flag)).toBe(0);
    if (master.flag) expect(await rawFlag(master, id)).toBe(0);

    await docMasterRepository.updateRow(master, id, { code: second, name: `${name}2`, flag: true, isActive: true, updatedBy: null });
    const again = await docMasterRepository.getRow(master, id);
    expect(again.is_active).toBe(1);
    expect(Number(again.flag)).toBe(master.flag ? 1 : 0);
  });

  it("a new row is active and its flag is off unless asked for", async () => {
    const id = await docMasterRepository.insertRow(master, { ...base(), code: code(), name: unique("Plain"), flag: false });
    const stored = await docMasterRepository.getRow(master, id);
    expect(stored.is_active).toBe(1);
    expect(Number(stored.flag)).toBe(0);
  });

  it("the code is unique within the campus (a duplicate is ER_DUP_ENTRY), and findByCode finds it", async () => {
    const dup = code();
    const id = await docMasterRepository.insertRow(master, { ...base(), code: dup, name: unique("One"), flag: false });
    await expect(docMasterRepository.insertRow(master, { ...base(), code: dup, name: unique("Two"), flag: false })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(Number((await docMasterRepository.findByCode(master, CAMPUS, dup)).id)).toBe(id);
    expect(await docMasterRepository.findByCode(master, CAMPUS, "NOSUCHCODE")).toBeNull();
    expect(await docMasterRepository.findByCode(master, CAMPUS + 1000, dup)).toBeNull();
  });

  it("the name is unique within the campus, and findByName finds it", async () => {
    const name = unique("Named");
    const id = await docMasterRepository.insertRow(master, { ...base(), code: code(), name, flag: false });
    await expect(docMasterRepository.insertRow(master, { ...base(), code: code(), name, flag: false })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(Number((await docMasterRepository.findByName(master, CAMPUS, name)).id)).toBe(id);
    expect(await docMasterRepository.findByName(master, CAMPUS, `${name}-none`)).toBeNull();
    expect(await docMasterRepository.findByName(master, CAMPUS + 1000, name)).toBeNull();
  });

  it("an update that would take another row's code or name is ER_DUP_ENTRY and changes nothing", async () => {
    const takenCode = code();
    const takenName = unique("Taken");
    await docMasterRepository.insertRow(master, { ...base(), code: takenCode, name: takenName, flag: false });
    const ownCode = code();
    const ownName = unique("Own");
    const id = await docMasterRepository.insertRow(master, { ...base(), code: ownCode, name: ownName, flag: false });
    await expect(docMasterRepository.updateRow(master, id, { code: takenCode, name: ownName, flag: false, isActive: true, updatedBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(docMasterRepository.updateRow(master, id, { code: ownCode, name: takenName, flag: false, isActive: true, updatedBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await docMasterRepository.getRow(master, id)).toMatchObject({ code: ownCode, name: ownName });
  });

  it("lists the campus's rows by name, inactive ones included, and nothing for another campus", async () => {
    const stamp = unique("Listed");
    const b = await docMasterRepository.insertRow(master, { ...base(), code: code(), name: `${stamp} B`, flag: false });
    const a = await docMasterRepository.insertRow(master, { ...base(), code: code(), name: `${stamp} A`, flag: true });
    await docMasterRepository.updateRow(master, a, { code: (await docMasterRepository.getRow(master, a)).code, name: `${stamp} A`, flag: true, isActive: false, updatedBy: null });

    const rows = await docMasterRepository.listRows(master, CAMPUS);
    const mine = rows.filter((r) => r.name.startsWith(stamp));
    expect(mine.map((r) => Number(r.id))).toEqual([a, b]);
    expect(mine[0]).toMatchObject({ is_active: 0 });
    expect(Number(mine[0].flag)).toBe(master.flag ? 1 : 0);
    expect(rows.every((r) => Number(r.campus_id) === CAMPUS)).toBe(true);
    expect(await docMasterRepository.listRows(master, CAMPUS + 1000)).toEqual([]);
  });

  it("getRow answers null for an id that does not exist", async () => {
    expect(await docMasterRepository.getRow(master, 0)).toBeNull();
  });

  it("records who created and who changed the row", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    const ownCode = code();
    const name = unique("Stamped");
    const id = await docMasterRepository.insertRow(master, { campusId: CAMPUS, code: ownCode, name, flag: false, createdBy: userId });
    const [[created]] = await db.query(`SELECT created_by, updated_by FROM ${master.table} WHERE id = ?`, [id]);
    expect([Number(created.created_by), created.updated_by]).toEqual([userId, null]);
    await docMasterRepository.updateRow(master, id, { code: ownCode, name, flag: false, isActive: true, updatedBy: userId });
    const [[row]] = await db.query(`SELECT created_by, updated_by FROM ${master.table} WHERE id = ?`, [id]);
    expect([Number(row.created_by), Number(row.updated_by)]).toEqual([userId, userId]);
  });
});

describe("the seeded lists (database/seeds/document-masters.js)", () => {
  const seeded = async (master) => (await docMasterRepository.listRows(master, CAMPUS)).map((r) => [r.code, Number(r.flag)]);

  it("has the three trusts and companies", async () => {
    expect((await seeded(DOC_MASTERS["legal-entities"])).map(([c]) => c)).toEqual(expect.arrayContaining(["QMT", "RMT", "QSSH"]));
  });

  it("has the four streams, and only Academic asks for the institution", async () => {
    expect(await seeded(DOC_MASTERS.streams)).toEqual(expect.arrayContaining([["COMMON", 0], ["ACADEMIC", 1], ["HOSPITAL", 0], ["LEGAL", 0]]));
  });

  it("has the three groups, and only Renewal needs validity dates", async () => {
    expect(await seeded(DOC_MASTERS.groups)).toEqual(expect.arrayContaining([["RENEWAL", 1], ["PERMANENT", 0], ["OCCASIONAL", 0]]));
  });
});

describe("migration 0029 rights", () => {
  const held = async (roleCode) => {
    const [rows] = await db.query(
      `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
        WHERE r.code = ? AND (p.code LIKE 'DOC.ENTITY.%' OR p.code LIKE 'DOC.STREAM.%' OR p.code LIKE 'DOC.GROUP.%')`,
      [roleCode],
    );
    return rows.map((r) => r.code).sort();
  };
  const menus = ["DOC.ENTITY", "DOC.GROUP", "DOC.STREAM"];
  const all = menus.flatMap((menu) => [`${menu}.ACCESS`, `${menu}.ADD`, `${menu}.EDIT`, `${menu}.VIEW`]);

  it("gave the Viewer Access + View and the administrators all four, for each of the three lists", async () => {
    expect(await held("VIEWER")).toEqual(menus.flatMap((menu) => [`${menu}.ACCESS`, `${menu}.VIEW`]));
    expect(await held("ADMIN")).toEqual(all);
    expect(await held("SUPER_ADMIN")).toEqual(all);
  });
});
