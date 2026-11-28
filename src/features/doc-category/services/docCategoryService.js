import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import * as docCategoryRepository from "@/features/doc-category/repositories/docCategoryRepository";
import { createDocCategorySchema, moveDocCategorySchema, updateDocCategorySchema } from "@/features/doc-category/validations/doc-category-validation";

export const MAX_LEVEL = 3; // master category -> sub category -> nested category
const LEVEL_NAMES = { 1: "master category", 2: "sub category", 3: "nested category" };

const notFound = () => new AppError("Category not found.", { code: "DOC_CATEGORY_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A category of another campus does not exist as far as this user is concerned.
const inCampus = (actor, category) => Number(category.campus_id) === Number(actor.activeCampusId);
const isActive = (category) => Boolean(Number(category.is_active));

// Categories belong to the whole campus, so their rights are campus-wide only.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function loadOwn(actor, id) {
  const category = await docCategoryRepository.getCategory(id);
  if (!category || !inCampus(actor, category)) throw notFound();
  return category;
}

async function assertNameFree(campusId, parentId, name, exceptId = null) {
  const same = await docCategoryRepository.findSiblingByName(campusId, parentId, name);
  if (same && Number(same.id) !== Number(exceptId)) throw errors.conflict("This name is already used at this level.");
}

export const docCategoryService = {
  // The whole tree plus the trust codes, for the three-column screen.
  async tree(actor) {
    await requireCampusWide(actor, "DOC.CATEGORY.VIEW");
    const [categories, entities] = await Promise.all([
      docCategoryRepository.listTree(actor.activeCampusId),
      docCategoryRepository.listEntityCodes(actor.activeCampusId),
    ]);
    return {
      categories: categories.map((c) => ({
        id: Number(c.id),
        parentId: c.parent_category_id == null ? null : Number(c.parent_category_id),
        levelNo: Number(c.level_no),
        categoryNo: c.category_no == null ? null : Number(c.category_no),
        name: c.name,
        isActive: isActive(c),
      })),
      entities: entities.map((e) => ({ code: e.code, name: e.name })),
    };
  },

  async create(actor, input) {
    const data = createDocCategorySchema.parse(input);
    await requireCampusWide(actor, "DOC.CATEGORY.ADD");

    // The level comes from the parent, never from the request.
    let levelNo = 1;
    if (data.parentId != null) {
      const parent = await loadOwn(actor, data.parentId);
      if (!isActive(parent)) throw errors.validation("The parent is inactive. Activate it first.");
      if (Number(parent.level_no) >= MAX_LEVEL) throw errors.validation("A nested category cannot have categories under it.");
      levelNo = Number(parent.level_no) + 1;
    }
    await assertNameFree(actor.activeCampusId, data.parentId, data.name);

    try {
      return await withTransaction(async (conn) => {
        // New rows go to the end of their list. The lock on the siblings keeps two saves from taking the same place.
        const siblings = await docCategoryRepository.listSiblingsForUpdate(actor.activeCampusId, data.parentId, conn);
        const sortOrder = siblings.reduce((highest, s) => Math.max(highest, Number(s.sort_order)), 0) + 1;
        // Only a master category has a number; it is issued here, in this transaction (rule 11).
        const categoryNo = levelNo === 1 ? await sequenceService.nextNumber(conn, { campusId: actor.activeCampusId, documentType: "DOCUMENT_CATEGORY" }) : null;
        const id = await docCategoryRepository.insertCategory(
          { campusId: actor.activeCampusId, parentId: data.parentId, levelNo, categoryNo, name: data.name, sortOrder, createdBy: actor.id },
          conn,
        );
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "document_categories",
          entityId: id,
          summary: `Document ${LEVEL_NAMES[levelNo]} "${data.name}" created`,
          newValues: { parentId: data.parentId, levelNo, categoryNo, name: data.name },
        });
        return { id, levelNo, categoryNo };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This name is already used at this level.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateDocCategorySchema.parse(input);
    await requireCampusWide(actor, "DOC.CATEGORY.EDIT");
    const category = await loadOwn(actor, id);
    const parentId = category.parent_category_id == null ? null : Number(category.parent_category_id);
    const before = { name: category.name, isActive: isActive(category) };

    if (data.name !== before.name) await assertNameFree(actor.activeCampusId, parentId, data.name, id);
    if (before.isActive && !data.isActive) {
      const used = await docCategoryRepository.countActiveChildren(id);
      if (used > 0) throw errors.conflict(`Deactivate the ${used} active ${used === 1 ? "category" : "categories"} under it first.`);
    }
    if (!before.isActive && data.isActive && parentId != null) {
      const parent = await docCategoryRepository.getCategory(parentId);
      if (parent && !isActive(parent)) throw errors.conflict("Its parent is inactive. Activate the parent first.");
    }

    try {
      await withTransaction(async (conn) => {
        await docCategoryRepository.updateCategory(id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: "document_categories",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Document category "${category.name}" deactivated` : `Document category "${category.name}" updated`,
          oldValues: before,
          newValues: { name: data.name, isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This name is already used at this level.");
      throw error;
    }
  },

  // Moves a category one place up or down among the children of its parent. At the end of the list it stays put.
  async move(actor, id, input) {
    const { direction } = moveDocCategorySchema.parse(input);
    await requireCampusWide(actor, "DOC.CATEGORY.EDIT");
    const category = await loadOwn(actor, id);
    const parentId = category.parent_category_id == null ? null : Number(category.parent_category_id);

    return withTransaction(async (conn) => {
      const siblings = await docCategoryRepository.listSiblingsForUpdate(actor.activeCampusId, parentId, conn);
      const from = siblings.findIndex((s) => Number(s.id) === Number(id));
      const to = direction === "up" ? from - 1 : from + 1;
      if (from === -1 || to < 0 || to >= siblings.length) return { moved: false };

      const order = siblings.map((s) => Number(s.id));
      [order[from], order[to]] = [order[to], order[from]];
      // Renumber 1, 2, 3 ... and write only the rows whose place changed.
      for (const [index, siblingId] of order.entries()) {
        const current = siblings.find((s) => Number(s.id) === siblingId);
        if (Number(current.sort_order) !== index + 1) await docCategoryRepository.setSortOrder(siblingId, index + 1, actor.id, conn);
      }
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "document_categories",
        entityId: Number(id),
        summary: `Document category "${category.name}" moved ${direction}`,
        oldValues: { position: from + 1 },
        newValues: { position: to + 1 },
      });
      return { moved: true };
    });
  },
};
