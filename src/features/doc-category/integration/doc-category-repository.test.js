import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as docCategoryRepository from "@/features/doc-category/repositories/docCategoryRepository";

import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

// Category numbers of the seed are 1 to 15; the rows made here use numbers far above them.
let number = 500;
const master = (patch = {}) =>
  docCategoryRepository.insertCategory({ campusId: CAMPUS, parentId: null, levelNo: 1, categoryNo: ++number, name: unique("Master"), sortOrder: 900, createdBy: null, ...patch });
const child = (parentId, levelNo, patch = {}) =>
  docCategoryRepository.insertCategory({ campusId: CAMPUS, parentId, levelNo, categoryNo: null, name: unique("Child"), sortOrder: 1, createdBy: null, ...patch });
const idsOf = (rows) => rows.map((r) => Number(r.id));

// The repository's SQL against the real schema (migration 0029).
describe("docCategoryRepository on MySQL", () => {
  it("inserts a category at each of the three levels and reads it back", async () => {
    const masterName = unique("Level one");
    const masterId = await master({ name: masterName, categoryNo: 777, sortOrder: 42 });
    const subId = await child(masterId, 2, { name: "Level two", sortOrder: 3 });
    const nestedId = await child(subId, 3, { name: "Level three", sortOrder: 5 });

    const m = await docCategoryRepository.getCategory(masterId);
    expect(m).toMatchObject({ parent_category_id: null, level_no: 1, category_no: 777, name: masterName, sort_order: 42, is_active: 1 });
    expect(Number(m.campus_id)).toBe(CAMPUS);

    const s = await docCategoryRepository.getCategory(subId);
    expect(s).toMatchObject({ level_no: 2, category_no: null, name: "Level two", sort_order: 3, is_active: 1 });
    expect(Number(s.parent_category_id)).toBe(masterId);

    const n = await docCategoryRepository.getCategory(nestedId);
    expect(n).toMatchObject({ level_no: 3, category_no: null, name: "Level three", sort_order: 5, is_active: 1 });
    expect(Number(n.parent_category_id)).toBe(subId);

    expect(await docCategoryRepository.getCategory(0)).toBeNull();
  });

  it("the schema refuses a tree the service would never build", async () => {
    const masterId = await master();
    const subId = await child(masterId, 2);
    // A fourth level, a child without a parent, a master category with a parent, and a number below level 1.
    await expect(child(subId, 4)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(child(null, 2)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(master({ parentId: masterId })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(child(masterId, 2, { categoryNo: 9 })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    // A parent that does not exist.
    await expect(child(999_999_999, 2)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("a name is unique among the children of one parent (a duplicate is ER_DUP_ENTRY), not across parents", async () => {
    const first = await master();
    const second = await master();
    const name = unique("Shared");
    const id = await child(first, 2, { name });
    await expect(child(first, 2, { name })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    // The same name under another parent, and one level down, is fine.
    const elsewhere = await child(second, 2, { name });
    const below = await child(id, 3, { name });
    expect(new Set([id, elsewhere, below]).size).toBe(3);
  });

  it("two master categories cannot share a name (no parent counts as one parent)", async () => {
    const name = unique("Top");
    await master({ name });
    await expect(master({ name })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("findSiblingByName looks under the given parent only, and among master categories for no parent", async () => {
    const name = unique("Find me");
    const masterId = await master({ name });
    const other = await master();
    const subId = await child(masterId, 2, { name });

    expect(Number((await docCategoryRepository.findSiblingByName(CAMPUS, null, name)).id)).toBe(masterId);
    expect(Number((await docCategoryRepository.findSiblingByName(CAMPUS, masterId, name)).id)).toBe(subId);
    expect(await docCategoryRepository.findSiblingByName(CAMPUS, other, name)).toBeNull();
    expect(await docCategoryRepository.findSiblingByName(CAMPUS, masterId, `${name}-none`)).toBeNull();
    expect(await docCategoryRepository.findSiblingByName(CAMPUS + 1000, null, name)).toBeNull();
  });

  it("updateCategory changes the name and the active flag and nothing else", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    const masterId = await master({ categoryNo: 778, sortOrder: 7 });
    const renamed = unique("Renamed");
    await docCategoryRepository.updateCategory(masterId, { name: renamed, isActive: false, updatedBy: userId });
    expect(await docCategoryRepository.getCategory(masterId)).toMatchObject({ name: renamed, is_active: 0, level_no: 1, category_no: 778, sort_order: 7, parent_category_id: null });
    const [[stamp]] = await db.query("SELECT updated_by FROM document_categories WHERE id = ?", [masterId]);
    expect(Number(stamp.updated_by)).toBe(userId);
    await docCategoryRepository.updateCategory(masterId, { name: renamed, isActive: true, updatedBy: null });
    expect((await docCategoryRepository.getCategory(masterId)).is_active).toBe(1);
  });

  it("a rename onto a sibling's name is ER_DUP_ENTRY", async () => {
    const masterId = await master();
    const taken = unique("Taken");
    await child(masterId, 2, { name: taken });
    const id = await child(masterId, 2);
    await expect(docCategoryRepository.updateCategory(id, { name: taken, isActive: true, updatedBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("listTree gives parents before children, each list by sort order and then name", async () => {
    const masterId = await master();
    const third = await child(masterId, 2, { name: "Zulu", sortOrder: 3 });
    const first = await child(masterId, 2, { name: "Yankee", sortOrder: 1 });
    // Two rows on the same place fall back to the name.
    const secondB = await child(masterId, 2, { name: "Bravo", sortOrder: 2 });
    const secondA = await child(masterId, 2, { name: "Alpha", sortOrder: 2 });
    const nested = await child(third, 3, { name: "Nested", sortOrder: 1 });

    const tree = await docCategoryRepository.listTree(CAMPUS);
    expect(idsOf(tree.filter((r) => Number(r.parent_category_id) === masterId))).toEqual([first, secondA, secondB, third]);

    const levels = tree.map((r) => r.level_no);
    expect([...levels].sort((a, b) => a - b)).toEqual(levels);
    const position = (id) => tree.findIndex((r) => Number(r.id) === id);
    expect(position(masterId)).toBeLessThan(position(first));
    expect(position(third)).toBeLessThan(position(nested));
    expect(tree.every((r) => Number(r.campus_id) === CAMPUS)).toBe(true);
  });

  it("listTree includes inactive categories and gives nothing for another campus", async () => {
    const masterId = await master();
    await docCategoryRepository.updateCategory(masterId, { name: unique("Off"), isActive: false, updatedBy: null });
    const tree = await docCategoryRepository.listTree(CAMPUS);
    expect(tree.find((r) => Number(r.id) === masterId)).toMatchObject({ is_active: 0 });
    expect(await docCategoryRepository.listTree(CAMPUS + 1000)).toEqual([]);
  });

  it("countActiveChildren counts the direct, active children only", async () => {
    const masterId = await master();
    expect(await docCategoryRepository.countActiveChildren(masterId)).toBe(0);
    const a = await child(masterId, 2);
    const b = await child(masterId, 2);
    await child(b, 3); // a grandchild is not a child of the master category
    expect(await docCategoryRepository.countActiveChildren(masterId)).toBe(2);
    expect(await docCategoryRepository.countActiveChildren(b)).toBe(1);

    await docCategoryRepository.updateCategory(a, { name: unique("Off"), isActive: false, updatedBy: null });
    expect(await docCategoryRepository.countActiveChildren(masterId)).toBe(1);
    expect(await docCategoryRepository.countActiveChildren(0)).toBe(0);
  });

  it("setSortOrder moves a row, and listSiblingsForUpdate reads the children in that order inside a transaction", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
    const masterId = await master();
    const a = await child(masterId, 2, { sortOrder: 1 });
    const b = await child(masterId, 2, { sortOrder: 2 });
    const c = await child(masterId, 2, { sortOrder: 3 });
    const siblings = () => withTransaction((conn) => docCategoryRepository.listSiblingsForUpdate(CAMPUS, masterId, conn));

    expect(idsOf(await siblings())).toEqual([a, b, c]);
    expect((await siblings()).map((r) => r.sort_order)).toEqual([1, 2, 3]);

    // Swap a and b, the way the service's move does.
    await withTransaction(async (conn) => {
      await docCategoryRepository.setSortOrder(b, 1, userId, conn);
      await docCategoryRepository.setSortOrder(a, 2, userId, conn);
    });
    expect(idsOf(await siblings())).toEqual([b, a, c]);
    expect(idsOf((await docCategoryRepository.listTree(CAMPUS)).filter((r) => Number(r.parent_category_id) === masterId))).toEqual([b, a, c]);
    expect(await docCategoryRepository.getCategory(a)).toMatchObject({ sort_order: 2 });
    const [[stamp]] = await db.query("SELECT updated_by FROM document_categories WHERE id = ?", [b]);
    expect(Number(stamp.updated_by)).toBe(userId);
  });

  it("setSortOrder is undone when its transaction rolls back", async () => {
    const masterId = await master();
    const a = await child(masterId, 2, { sortOrder: 1 });
    await expect(
      withTransaction(async (conn) => {
        await docCategoryRepository.setSortOrder(a, 9, null, conn);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await docCategoryRepository.getCategory(a)).toMatchObject({ sort_order: 1 });
  });

  it("listSiblingsForUpdate reads the master categories for no parent, ties broken by id", async () => {
    const first = await master({ sortOrder: 950 });
    const second = await master({ sortOrder: 950 });
    const ids = idsOf(await withTransaction((conn) => docCategoryRepository.listSiblingsForUpdate(CAMPUS, null, conn)));
    expect(ids.indexOf(first)).toBeGreaterThan(-1);
    expect(ids.indexOf(second)).toBe(ids.indexOf(first) + 1);
    // None of them has a parent.
    const [rows] = await db.query("SELECT COUNT(*) AS n FROM document_categories WHERE id IN (?) AND parent_category_id IS NOT NULL", [ids]);
    expect(Number(rows[0].n)).toBe(0);
  });

  it("listEntityCodes gives the active trusts and companies of the campus", async () => {
    const codes = (await docCategoryRepository.listEntityCodes(CAMPUS)).map((e) => e.code);
    expect(codes.slice(0, 3)).toEqual(["QMT", "RMT", "QSSH"]);

    const off = `X${Date.now().toString(36).slice(-6)}`.toUpperCase();
    await db.execute("INSERT INTO legal_entities (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, off, unique("Inactive trust")]);
    const after = await docCategoryRepository.listEntityCodes(CAMPUS);
    expect(after.map((e) => e.code)).not.toContain(off);
    expect(after[0]).toEqual({ code: "QMT", name: "Quilon Medical Trust" });
    expect(await docCategoryRepository.listEntityCodes(CAMPUS + 1000)).toEqual([]);
  });
});

describe("the seeded category tree (database/seeds/document-masters.js)", () => {
  it("has the 15 master categories numbered 1 to 15 in order", async () => {
    const [rows] = await db.query(
      "SELECT category_no, name, sort_order FROM document_categories WHERE campus_id = ? AND level_no = 1 AND category_no BETWEEN 1 AND 15 ORDER BY category_no",
      [CAMPUS],
    );
    expect(rows.map((r) => r.category_no)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(rows.map((r) => r.sort_order)).toEqual(rows.map((r) => r.category_no));
    expect(rows[0].name).toBe("Trust Constitution & Governance");
    expect(rows[2].name).toBe("Land & Property");
    expect(rows[14].name).toBe("Vehicles");
  });

  it("has sub categories under them, and nested categories under a few", async () => {
    const [[land]] = await db.query("SELECT id FROM document_categories WHERE campus_id = ? AND level_no = 1 AND name = 'Land & Property'", [CAMPUS]);
    const [subs] = await db.query("SELECT id, name, level_no, category_no FROM document_categories WHERE parent_category_id = ? ORDER BY sort_order", [land.id]);
    expect(subs.map((s) => s.name)).toEqual([
      "Ownership", "Title deeds", "Survey records", "Encumbrances", "Land tax", "Powers of attorney",
      "Possession certificate", "Topography drawing", "Sketches", "Land documents",
    ]);
    expect(subs.every((s) => s.level_no === 2 && s.category_no === null)).toBe(true);

    const [nested] = await db.query(
      `SELECT n.name, n.level_no FROM document_categories n JOIN document_categories s ON s.id = n.parent_category_id
        WHERE s.campus_id = ? AND s.name = 'Affiliation orders' ORDER BY n.sort_order`,
      [CAMPUS],
    );
    expect(nested).toEqual([
      { name: "Indian Nursing Council", level_no: 3 },
      { name: "Kerala University of Health Sciences", level_no: 3 },
      { name: "Kerala Nursing & Midwives Council", level_no: 3 },
    ]);
  });

  it("left the DOCUMENT_CATEGORY counter at the highest number in use, so the next master category continues after it", async () => {
    const [[counter]] = await db.query("SELECT last_number FROM document_sequences WHERE campus_id = ? AND document_type = 'DOCUMENT_CATEGORY' AND sequence_year = 0", [CAMPUS]);
    expect(Number(counter.last_number)).toBeGreaterThanOrEqual(15);
  });
});

describe("migration 0029 rights for categories", () => {
  const held = async (roleCode) => {
    const [rows] = await db.query(
      `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
        WHERE r.code = ? AND p.code LIKE 'DOC.CATEGORY.%'`,
      [roleCode],
    );
    return rows.map((r) => r.code).sort();
  };

  it("gave the Viewer Access + View and the administrators all four", async () => {
    expect(await held("VIEWER")).toEqual(["DOC.CATEGORY.ACCESS", "DOC.CATEGORY.VIEW"]);
    expect(await held("ADMIN")).toEqual(["DOC.CATEGORY.ACCESS", "DOC.CATEGORY.ADD", "DOC.CATEGORY.EDIT", "DOC.CATEGORY.VIEW"]);
    expect(await held("SUPER_ADMIN")).toEqual(["DOC.CATEGORY.ACCESS", "DOC.CATEGORY.ADD", "DOC.CATEGORY.EDIT", "DOC.CATEGORY.VIEW"]);
  });
});
