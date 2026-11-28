import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn(async () => 16) } }));
vi.mock("@/features/doc-category/repositories/docCategoryRepository", () => ({
  listTree: vi.fn(),
  getCategory: vi.fn(),
  findSiblingByName: vi.fn(),
  listSiblingsForUpdate: vi.fn(),
  insertCategory: vi.fn(),
  updateCategory: vi.fn(),
  setSortOrder: vi.fn(),
  countActiveChildren: vi.fn(),
  listEntityCodes: vi.fn(),
}));

const repo = await import("@/features/doc-category/repositories/docCategoryRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { withTransaction } = await import("@/lib/db/transaction");
const { MAX_LEVEL, docCategoryService } = await import("@/features/doc-category/services/docCategoryService");

// One branch of the tree: master 1 -> sub 11 -> nested 111. Sub 11 sits between its siblings 10 and 12.
const MASTER = { id: 1, campus_id: 1, parent_category_id: null, level_no: 1, category_no: 3, name: "Land & Property", sort_order: 3, is_active: 1 };
const SUB = { id: 11, campus_id: 1, parent_category_id: 1, level_no: 2, category_no: null, name: "Title deeds", sort_order: 2, is_active: 1 };
const NESTED = { id: 111, campus_id: 1, parent_category_id: 11, level_no: 3, category_no: null, name: "Old deeds", sort_order: 1, is_active: 1 };
const SIBLINGS = [
  { id: 10, sort_order: 1 },
  { id: 11, sort_order: 2 },
  { id: 12, sort_order: 3 },
];

let categories;
// Changes one category of the tree for a single test.
const given = (id, patch) => {
  categories[id] = { ...categories[id], ...patch };
};

const manager = makeActor({ permissions: ["DOC.CATEGORY.ACCESS", "DOC.CATEGORY.VIEW", "DOC.CATEGORY.ADD", "DOC.CATEGORY.EDIT"] });
const validUpdate = { name: "Title deeds", isActive: true };
const duplicate = () => Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" });

beforeEach(() => {
  vi.clearAllMocks();
  categories = { 1: { ...MASTER }, 11: { ...SUB }, 111: { ...NESTED } };
  repo.getCategory.mockImplementation(async (id) => categories[Number(id)] ?? null);
  repo.listTree.mockResolvedValue([MASTER, SUB, NESTED]);
  repo.listEntityCodes.mockResolvedValue([{ code: "QMT", name: "Quilon Medical Trust" }]);
  repo.findSiblingByName.mockResolvedValue(null);
  repo.listSiblingsForUpdate.mockResolvedValue(SIBLINGS.map((s) => ({ ...s })));
  repo.insertCategory.mockResolvedValue(200);
  repo.updateCategory.mockResolvedValue(undefined);
  repo.setSortOrder.mockResolvedValue(undefined);
  repo.countActiveChildren.mockResolvedValue(0);
  sequenceService.nextNumber.mockResolvedValue(16);
});

authorizationCases({
  name: "docCategoryService.tree",
  right: "DOC.CATEGORY.VIEW",
  call: (actor) => docCategoryService.tree(actor),
  untouched: () => {
    expect(repo.listTree).not.toHaveBeenCalled();
    expect(repo.listEntityCodes).not.toHaveBeenCalled();
  },
});

authorizationCases({
  name: "docCategoryService.create (a master category)",
  right: "DOC.CATEGORY.ADD",
  call: (actor) => docCategoryService.create(actor, { parentId: null, name: "New master" }),
  untouched: () => {
    expect(repo.insertCategory).not.toHaveBeenCalled();
    expect(sequenceService.nextNumber).not.toHaveBeenCalled();
  },
});

authorizationCases({
  name: "docCategoryService.create (under category 1)",
  right: "DOC.CATEGORY.ADD",
  call: (actor) => docCategoryService.create(actor, { parentId: 1, name: "New sub" }),
  untouched: () => {
    expect(repo.getCategory).not.toHaveBeenCalled();
    expect(repo.insertCategory).not.toHaveBeenCalled();
  },
});

authorizationCases({
  name: "docCategoryService.update (category 11)",
  right: "DOC.CATEGORY.EDIT",
  call: (actor) => docCategoryService.update(actor, 11, { name: "Renamed", isActive: true }),
  untouched: () => {
    expect(repo.getCategory).not.toHaveBeenCalled();
    expect(repo.updateCategory).not.toHaveBeenCalled();
  },
});

authorizationCases({
  name: "docCategoryService.move (category 11)",
  right: "DOC.CATEGORY.EDIT",
  call: (actor) => docCategoryService.move(actor, 11, { direction: "up" }),
  untouched: () => {
    expect(repo.listSiblingsForUpdate).not.toHaveBeenCalled();
    expect(repo.setSortOrder).not.toHaveBeenCalled();
  },
});

describe("docCategoryService rights are separate", () => {
  it("View does not add, Add does not edit or reorder, and Edit does not add", async () => {
    const reader = makeActor({ permissions: ["DOC.CATEGORY.ACCESS", "DOC.CATEGORY.VIEW"] });
    const adder = makeActor({ permissions: ["DOC.CATEGORY.ADD"] });
    const editor = makeActor({ permissions: ["DOC.CATEGORY.EDIT"] });
    await expect(docCategoryService.create(reader, { parentId: null, name: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(docCategoryService.update(adder, 11, validUpdate)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(docCategoryService.move(adder, 11, { direction: "up" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(docCategoryService.create(editor, { parentId: null, name: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(docCategoryService.tree(makeActor({ permissions: ["DOC.CATEGORY.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertCategory).not.toHaveBeenCalled();
    expect(repo.updateCategory).not.toHaveBeenCalled();
    expect(repo.setSortOrder).not.toHaveBeenCalled();
    expect(repo.listTree).not.toHaveBeenCalled();
  });
});

describe("docCategoryService.tree", () => {
  it("returns the campus's categories in the shape the screen uses, with the trust codes", async () => {
    repo.listTree.mockResolvedValue([MASTER, { ...SUB, id: "11", parent_category_id: "1", level_no: "2", is_active: 0 }, NESTED]);
    const tree = await docCategoryService.tree(manager);
    expect(repo.listTree).toHaveBeenCalledWith(1);
    expect(repo.listEntityCodes).toHaveBeenCalledWith(1);
    expect(tree).toEqual({
      categories: [
        { id: 1, parentId: null, levelNo: 1, categoryNo: 3, name: "Land & Property", isActive: true },
        { id: 11, parentId: 1, levelNo: 2, categoryNo: null, name: "Title deeds", isActive: false },
        { id: 111, parentId: 11, levelNo: 3, categoryNo: null, name: "Old deeds", isActive: true },
      ],
      entities: [{ code: "QMT", name: "Quilon Medical Trust" }],
    });
  });
});

describe("docCategoryService.create — the level comes from the parent", () => {
  it("has three levels", () => {
    expect(MAX_LEVEL).toBe(3);
  });

  it("no parent: a master category (level 1) that takes its number from sequenceService.nextNumber in the transaction", async () => {
    const result = await docCategoryService.create(manager, { parentId: null, name: "New master" });
    expect(result).toEqual({ id: 200, levelNo: 1, categoryNo: 16 });
    expect(repo.getCategory).not.toHaveBeenCalled();
    expect(sequenceService.nextNumber).toHaveBeenCalledTimes(1);
    expect(sequenceService.nextNumber).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "DOCUMENT_CATEGORY" });
    expect(repo.insertCategory).toHaveBeenCalledWith({ campusId: 1, parentId: null, levelNo: 1, categoryNo: 16, name: "New master", sortOrder: 4, createdBy: manager.id }, TX);
  });

  it("under a master category: a sub category (level 2) without a number", async () => {
    const result = await docCategoryService.create(manager, { parentId: 1, name: "New sub" });
    expect(result).toEqual({ id: 200, levelNo: 2, categoryNo: null });
    expect(sequenceService.nextNumber).not.toHaveBeenCalled();
    expect(repo.insertCategory).toHaveBeenCalledWith(expect.objectContaining({ parentId: 1, levelNo: 2, categoryNo: null, name: "New sub" }), TX);
  });

  it("under a sub category: a nested category (level 3) without a number", async () => {
    const result = await docCategoryService.create(manager, { parentId: 11, name: "New nested" });
    expect(result).toEqual({ id: 200, levelNo: 3, categoryNo: null });
    expect(sequenceService.nextNumber).not.toHaveBeenCalled();
    expect(repo.insertCategory).toHaveBeenCalledWith(expect.objectContaining({ parentId: 11, levelNo: 3, categoryNo: null }), TX);
  });

  it("refuses a parent at level 3: a nested category cannot have categories under it", async () => {
    await expect(docCategoryService.create(manager, { parentId: 111, name: "Too deep" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
      message: "A nested category cannot have categories under it.",
    });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.insertCategory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("ignores a level or a number sent by the client", async () => {
    await docCategoryService.create(manager, { parentId: 1, name: "Sneaky", levelNo: 1, categoryNo: 99, sortOrder: 1 });
    expect(repo.insertCategory).toHaveBeenCalledWith(expect.objectContaining({ levelNo: 2, categoryNo: null, sortOrder: 4 }), TX);
  });

  it("refuses an inactive parent", async () => {
    given(1, { is_active: 0 });
    await expect(docCategoryService.create(manager, { parentId: 1, name: "New sub" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
      message: "The parent is inactive. Activate it first.",
    });
    expect(repo.insertCategory).not.toHaveBeenCalled();
  });

  it("a parent that does not exist, or belongs to another campus, is DOC_CATEGORY_NOT_FOUND", async () => {
    await expect(docCategoryService.create(manager, { parentId: 999, name: "Orphan" })).rejects.toMatchObject({ code: "DOC_CATEGORY_NOT_FOUND", status: 404 });
    given(1, { campus_id: 2 });
    await expect(docCategoryService.create(manager, { parentId: 1, name: "Foreign" })).rejects.toMatchObject({ code: "DOC_CATEGORY_NOT_FOUND" });
    expect(repo.findSiblingByName).not.toHaveBeenCalled();
    expect(repo.insertCategory).not.toHaveBeenCalled();
  });
});

describe("docCategoryService.create — names, order and audit", () => {
  it("refuses a name a sibling already has (409) and writes nothing", async () => {
    repo.findSiblingByName.mockResolvedValue({ id: 12 });
    await expect(docCategoryService.create(manager, { parentId: 1, name: " Title deeds " })).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: "This name is already used at this level.",
    });
    expect(repo.findSiblingByName).toHaveBeenCalledWith(1, 1, "Title deeds");
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.insertCategory).not.toHaveBeenCalled();
    expect(sequenceService.nextNumber).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("looks for a master category's name among the master categories", async () => {
    await docCategoryService.create(manager, { parentId: null, name: "New master" });
    expect(repo.findSiblingByName).toHaveBeenCalledWith(1, null, "New master");
  });

  it("turns a duplicate the database catches (two people saving at once) into a 409", async () => {
    repo.insertCategory.mockRejectedValue(duplicate());
    await expect(docCategoryService.create(manager, { parentId: 1, name: "Race" })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("puts the new row after the last sibling, read under a lock in the same transaction", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 10, sort_order: "7" }, { id: 12, sort_order: 2 }]);
    await docCategoryService.create(manager, { parentId: 1, name: "Last" });
    expect(repo.listSiblingsForUpdate).toHaveBeenCalledWith(1, 1, TX);
    expect(repo.insertCategory).toHaveBeenCalledWith(expect.objectContaining({ sortOrder: 8 }), TX);
  });

  it("the first child of a parent gets place 1", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([]);
    await docCategoryService.create(manager, { parentId: 11, name: "First" });
    expect(repo.listSiblingsForUpdate).toHaveBeenCalledWith(1, 11, TX);
    expect(repo.insertCategory).toHaveBeenCalledWith(expect.objectContaining({ sortOrder: 1 }), TX);
  });

  it("writes the row and the audit row in the same transaction", async () => {
    await docCategoryService.create(manager, { parentId: 1, name: "New sub" });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        eventType: "CREATE",
        entityType: "document_categories",
        entityId: 200,
        summary: 'Document sub category "New sub" created',
        newValues: { parentId: 1, levelNo: 2, categoryNo: null, name: "New sub" },
      },
      TX,
    );
  });

  it("names the level in the audit summary", async () => {
    await docCategoryService.create(manager, { parentId: null, name: "M" });
    expect(auditService.record).toHaveBeenLastCalledWith(expect.objectContaining({ summary: 'Document master category "M" created', newValues: { parentId: null, levelNo: 1, categoryNo: 16, name: "M" } }), TX);
    await docCategoryService.create(manager, { parentId: 11, name: "N" });
    expect(auditService.record).toHaveBeenLastCalledWith(expect.objectContaining({ summary: 'Document nested category "N" created' }), TX);
  });

  it("fails the whole save when the number cannot be issued or the audit row cannot be written", async () => {
    sequenceService.nextNumber.mockRejectedValueOnce(new Error("sequence down"));
    await expect(docCategoryService.create(manager, { parentId: null, name: "M" })).rejects.toThrow("sequence down");
    expect(repo.insertCategory).not.toHaveBeenCalled();
    auditService.record.mockRejectedValueOnce(new Error("audit down"));
    await expect(docCategoryService.create(manager, { parentId: null, name: "M" })).rejects.toThrow("audit down");
  });

  it("rejects a blank name or a bad parent id before touching the database", async () => {
    await expect(docCategoryService.create(manager, { parentId: null, name: " " })).rejects.toThrow();
    await expect(docCategoryService.create(manager, { parentId: "1", name: "X" })).rejects.toThrow();
    await expect(docCategoryService.create(manager, { name: "X" })).rejects.toThrow();
    expect(repo.getCategory).not.toHaveBeenCalled();
    expect(repo.findSiblingByName).not.toHaveBeenCalled();
    expect(repo.insertCategory).not.toHaveBeenCalled();
  });
});

describe("docCategoryService.update", () => {
  it("renames and audits in the same transaction", async () => {
    await docCategoryService.update(manager, 11, { name: " Deeds of title ", isActive: true });
    expect(repo.findSiblingByName).toHaveBeenCalledWith(1, 1, "Deeds of title");
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.updateCategory).toHaveBeenCalledWith(11, { name: "Deeds of title", isActive: true, updatedBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        eventType: "UPDATE",
        entityType: "document_categories",
        entityId: 11,
        summary: 'Document category "Title deeds" updated',
        oldValues: { name: "Title deeds", isActive: true },
        newValues: { name: "Deeds of title", isActive: true },
      },
      TX,
    );
  });

  it("refuses a name a sibling already has, but not its own", async () => {
    repo.findSiblingByName.mockResolvedValue({ id: 12 });
    await expect(docCategoryService.update(manager, 11, { name: "Survey records", isActive: true })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(repo.updateCategory).not.toHaveBeenCalled();
    repo.findSiblingByName.mockResolvedValue({ id: "11" });
    await docCategoryService.update(manager, 11, { name: "TITLE DEEDS", isActive: true });
    expect(repo.updateCategory).toHaveBeenCalledWith(11, expect.objectContaining({ name: "TITLE DEEDS" }), TX);
  });

  it("does not look for a duplicate when the name is unchanged", async () => {
    repo.findSiblingByName.mockResolvedValue({ id: 12 });
    await docCategoryService.update(manager, 11, validUpdate);
    expect(repo.findSiblingByName).not.toHaveBeenCalled();
    expect(repo.updateCategory).toHaveBeenCalled();
  });

  it("a master category's name is checked among the master categories", async () => {
    await docCategoryService.update(manager, 1, { name: "Land", isActive: true });
    expect(repo.findSiblingByName).toHaveBeenCalledWith(1, null, "Land");
  });

  it("turns a duplicate the database catches into a 409", async () => {
    repo.updateCategory.mockRejectedValue(duplicate());
    await expect(docCategoryService.update(manager, 11, { name: "Race", isActive: true })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("deactivates a category without active children and says so in the audit summary", async () => {
    await docCategoryService.update(manager, 11, { ...validUpdate, isActive: false });
    expect(repo.countActiveChildren).toHaveBeenCalledWith(11);
    expect(repo.updateCategory).toHaveBeenCalledWith(11, expect.objectContaining({ isActive: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ summary: 'Document category "Title deeds" deactivated', oldValues: { name: "Title deeds", isActive: true }, newValues: { name: "Title deeds", isActive: false } }),
      TX,
    );
  });

  it("refuses to deactivate while active children exist", async () => {
    repo.countActiveChildren.mockResolvedValue(2);
    await expect(docCategoryService.update(manager, 1, { name: "Land & Property", isActive: false })).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: "Deactivate the 2 active categories under it first.",
    });
    repo.countActiveChildren.mockResolvedValue(1);
    await expect(docCategoryService.update(manager, 1, { name: "Land & Property", isActive: false })).rejects.toMatchObject({ message: "Deactivate the 1 active category under it first." });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.updateCategory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("does not count children when the category stays active or was already inactive", async () => {
    repo.countActiveChildren.mockResolvedValue(5);
    await docCategoryService.update(manager, 1, { name: "Land", isActive: true });
    given(1, { is_active: 0 });
    await docCategoryService.update(manager, 1, { name: "Land again", isActive: false });
    expect(repo.countActiveChildren).not.toHaveBeenCalled();
    expect(repo.updateCategory).toHaveBeenCalledTimes(2);
  });

  it("refuses to activate while the parent is inactive", async () => {
    given(1, { is_active: 0 });
    given(11, { is_active: 0 });
    await expect(docCategoryService.update(manager, 11, { ...validUpdate, isActive: true })).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: "Its parent is inactive. Activate the parent first.",
    });
    expect(repo.updateCategory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("activates under an active parent, and a master category (no parent) at any time", async () => {
    given(11, { is_active: 0 });
    await docCategoryService.update(manager, 11, { ...validUpdate, isActive: true });
    expect(repo.updateCategory).toHaveBeenLastCalledWith(11, expect.objectContaining({ isActive: true }), TX);
    expect(auditService.record).toHaveBeenLastCalledWith(expect.objectContaining({ summary: 'Document category "Title deeds" updated', oldValues: { name: "Title deeds", isActive: false } }), TX);

    given(1, { is_active: 0 });
    await docCategoryService.update(manager, 1, { name: "Land & Property", isActive: true });
    expect(repo.updateCategory).toHaveBeenLastCalledWith(1, expect.objectContaining({ isActive: true }), TX);
  });

  it("an inactive category under an inactive parent can still be renamed while it stays inactive", async () => {
    given(1, { is_active: 0 });
    given(11, { is_active: 0 });
    await docCategoryService.update(manager, 11, { name: "Renamed", isActive: false });
    expect(repo.updateCategory).toHaveBeenCalledWith(11, { name: "Renamed", isActive: false, updatedBy: manager.id }, TX);
  });

  it("never moves the category to another parent or level", async () => {
    await docCategoryService.update(manager, 11, { name: "Renamed", isActive: true, parentId: 99, levelNo: 1, categoryNo: 5 });
    expect(repo.updateCategory).toHaveBeenCalledWith(11, { name: "Renamed", isActive: true, updatedBy: manager.id }, TX);
  });

  it("a missing category, or one of another campus, is DOC_CATEGORY_NOT_FOUND and nothing is written", async () => {
    await expect(docCategoryService.update(manager, 999, validUpdate)).rejects.toMatchObject({ code: "DOC_CATEGORY_NOT_FOUND", status: 404 });
    given(11, { campus_id: 2 });
    await expect(docCategoryService.update(manager, 11, validUpdate)).rejects.toMatchObject({ code: "DOC_CATEGORY_NOT_FOUND" });
    expect(repo.countActiveChildren).not.toHaveBeenCalled();
    expect(repo.updateCategory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("rejects a blank name or a missing active flag before touching the database", async () => {
    await expect(docCategoryService.update(manager, 11, { name: " ", isActive: true })).rejects.toThrow();
    await expect(docCategoryService.update(manager, 11, { name: "X" })).rejects.toThrow();
    expect(repo.getCategory).not.toHaveBeenCalled();
  });
});

describe("docCategoryService.move", () => {
  const placesWritten = () => repo.setSortOrder.mock.calls.map(([id, place]) => [id, place]);

  it("up: swaps with the sibling above, writing only the two rows that changed, in one transaction with the audit row", async () => {
    const result = await docCategoryService.move(manager, 11, { direction: "up" });
    expect(result).toEqual({ moved: true });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.listSiblingsForUpdate).toHaveBeenCalledWith(1, 1, TX);
    expect(placesWritten()).toEqual([[11, 1], [10, 2]]);
    for (const call of repo.setSortOrder.mock.calls) expect(call.slice(2)).toEqual([manager.id, TX]);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        eventType: "UPDATE",
        entityType: "document_categories",
        entityId: 11,
        summary: 'Document category "Title deeds" moved up',
        oldValues: { position: 2 },
        newValues: { position: 1 },
      },
      TX,
    );
  });

  it("down: swaps with the sibling below", async () => {
    expect(await docCategoryService.move(manager, 11, { direction: "down" })).toEqual({ moved: true });
    expect(placesWritten()).toEqual([[12, 2], [11, 3]]);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ summary: 'Document category "Title deeds" moved down', oldValues: { position: 2 }, newValues: { position: 3 } }),
      TX,
    );
  });

  it("is a no-op at the top of the list: nothing written, nothing audited", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 11, sort_order: 1 }, { id: 12, sort_order: 2 }]);
    expect(await docCategoryService.move(manager, 11, { direction: "up" })).toEqual({ moved: false });
    expect(repo.setSortOrder).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("is a no-op at the end of the list, and for an only child", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 10, sort_order: 1 }, { id: 11, sort_order: 2 }]);
    expect(await docCategoryService.move(manager, 11, { direction: "down" })).toEqual({ moved: false });
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 11, sort_order: 1 }]);
    expect(await docCategoryService.move(manager, 11, { direction: "up" })).toEqual({ moved: false });
    expect(await docCategoryService.move(manager, 11, { direction: "down" })).toEqual({ moved: false });
    expect(repo.setSortOrder).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("is a no-op when the category is not among the rows read under the lock", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 10, sort_order: 1 }, { id: 12, sort_order: 2 }]);
    expect(await docCategoryService.move(manager, 11, { direction: "down" })).toEqual({ moved: false });
    expect(repo.setSortOrder).not.toHaveBeenCalled();
  });

  it("renumbers 1, 2, 3 ... when the stored places have gaps or repeats", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 10, sort_order: 5 }, { id: 11, sort_order: 9 }, { id: 12, sort_order: 9 }]);
    await docCategoryService.move(manager, 11, { direction: "up" });
    expect(placesWritten()).toEqual([[11, 1], [10, 2], [12, 3]]);
  });

  it("takes ids as the database or a URL may give them (text)", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: "10", sort_order: "1" }, { id: "11", sort_order: "2" }]);
    expect(await docCategoryService.move(manager, "11", { direction: "up" })).toEqual({ moved: true });
    expect(placesWritten()).toEqual([[11, 1], [10, 2]]);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityId: 11 }), TX);
  });

  it("moves a master category among the master categories", async () => {
    repo.listSiblingsForUpdate.mockResolvedValue([{ id: 1, sort_order: 1 }, { id: 2, sort_order: 2 }]);
    await docCategoryService.move(manager, 1, { direction: "down" });
    expect(repo.listSiblingsForUpdate).toHaveBeenCalledWith(1, null, TX);
    expect(placesWritten()).toEqual([[2, 1], [1, 2]]);
  });

  it("a missing category, or one of another campus, is DOC_CATEGORY_NOT_FOUND", async () => {
    await expect(docCategoryService.move(manager, 999, { direction: "up" })).rejects.toMatchObject({ code: "DOC_CATEGORY_NOT_FOUND", status: 404 });
    given(11, { campus_id: 2 });
    await expect(docCategoryService.move(manager, 11, { direction: "up" })).rejects.toMatchObject({ code: "DOC_CATEGORY_NOT_FOUND" });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.setSortOrder).not.toHaveBeenCalled();
  });

  it("rejects a direction other than up or down before touching the database", async () => {
    for (const input of [{ direction: "left" }, { direction: "" }, {}, { direction: "UP" }]) {
      await expect(docCategoryService.move(manager, 11, input)).rejects.toThrow();
    }
    expect(repo.getCategory).not.toHaveBeenCalled();
    expect(repo.setSortOrder).not.toHaveBeenCalled();
  });
});
