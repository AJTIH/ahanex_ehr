import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import {
  createCategorySchema,
  createProcedureSchema,
  updateCategorySchema,
  updateProcedureSchema,
} from "@/features/procedure/validations/procedure-validation";

// The one owner of procedure_categories and procedures (the groups are a CLINIC_MASTERS list). Order inside every write:
// permission -> validate -> business rules -> one transaction (write + audit). Nothing is deleted: "delete" deactivates.

const categoryNotFound = () => new AppError("Procedure category not found.", { code: "PROCEDURE_CATEGORY_NOT_FOUND", status: 404 });
const procedureNotFound = () => new AppError("Procedure not found.", { code: "PROCEDURE_NOT_FOUND", status: 404 });
const GROUPS = CLINIC_MASTERS["procedure-groups"];

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A row of another campus does not exist as far as this user is concerned.
const inCampus = (actor, row) => Boolean(row) && row.campusId === Number(actor.activeCampusId);

async function loadCategory(actor, id) {
  const category = await procedureRepository.getCategory(id);
  if (!inCampus(actor, category)) throw categoryNotFound();
  return category;
}

async function loadProcedure(actor, id) {
  const procedure = await procedureRepository.getProcedure(id);
  if (!inCampus(actor, procedure)) throw procedureNotFound();
  return procedure;
}

// The group must exist in this campus and be in use (an existing row may keep a group that was deactivated later).
async function assertGroup(actor, groupId, { keepId = null } = {}) {
  const group = await clinicMasterRepository.getRow(GROUPS, groupId);
  if (!group || Number(group.campus_id) !== Number(actor.activeCampusId)) throw errors.validation("Choose a procedure group that exists.");
  if (!Number(group.is_active) && Number(groupId) !== Number(keepId)) throw errors.validation("Choose a procedure group that is in use.");
}

// The category belongs to the group, and both are in use (an existing procedure may keep a group or category deactivated since).
async function assertLinks(actor, data, { keep = null } = {}) {
  const category = await procedureRepository.getCategory(data.categoryId);
  if (!inCampus(actor, category)) throw errors.validation("Choose a procedure category that exists.");
  if (category.groupId !== data.groupId) throw errors.validation("The category does not belong to the chosen group.");
  if (!category.isActive && keep?.categoryId !== category.id) throw errors.validation("Choose a procedure category that is in use.");
  await assertGroup(actor, data.groupId, { keepId: keep?.groupId ?? null });
}

const categorySnapshot = (c) => ({ code: c.code, name: c.name, groupId: c.groupId, isActive: c.isActive });
const procedureSnapshot = (p) => ({
  code: p.code,
  name: p.name,
  groupId: p.groupId,
  categoryId: p.categoryId,
  rate: p.rate,
  minAmount: p.minAmount,
  maxAmount: p.maxAmount,
  isActive: p.isActive,
});
const procedureValues = (d) => ({
  code: d.code,
  name: d.name,
  groupId: d.groupId,
  categoryId: d.categoryId,
  rate: d.rate,
  minAmount: d.minAmount,
  maxAmount: d.maxAmount,
});

export const procedureService = {
  // ---- categories ----
  async listCategories(actor) {
    await requirePermission(actor, "CLINIC.PROCCAT.VIEW");
    return procedureRepository.listCategories(actor.activeCampusId);
  },

  async getCategory(actor, id) {
    await requirePermission(actor, "CLINIC.PROCCAT.VIEW");
    return loadCategory(actor, id);
  },

  // The groups the category form can choose from (the group the category already has stays in the list when editing).
  async categoryFormOptions(actor, { includeGroupId = null } = {}) {
    await requirePermission(actor, "CLINIC.PROCCAT.VIEW");
    const groups = await clinicMasterRepository.listRows(GROUPS, actor.activeCampusId);
    return groups.filter((g) => Number(g.is_active) || Number(g.id) === Number(includeGroupId)).map((g) => ({ id: Number(g.id), name: g.name }));
  },

  async createCategory(actor, input) {
    await requirePermission(actor, "CLINIC.PROCCAT.ADD");
    const data = createCategorySchema.parse(input);
    await assertGroup(actor, data.groupId);
    if (await procedureRepository.findCategoryByCode(actor.activeCampusId, data.code)) throw errors.conflict("A procedure category with this code already exists.");
    if (await procedureRepository.findCategoryByName(data.groupId, data.name)) throw errors.conflict("This group already has a category with this name.");
    try {
      return await withTransaction(async (conn) => {
        const id = await procedureRepository.insertCategory({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "procedure_categories",
          entityId: id,
          summary: `Procedure category ${data.code} created`,
          newValues: { code: data.code, name: data.name, groupId: data.groupId },
        });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A procedure category with this code or name already exists.");
      throw error;
    }
  },

  async updateCategory(actor, id, input) {
    await requirePermission(actor, "CLINIC.PROCCAT.EDIT");
    const data = updateCategorySchema.parse(input);
    const before = await loadCategory(actor, id);
    await assertGroup(actor, data.groupId, { keepId: before.groupId });
    if (data.code !== before.code) {
      const other = await procedureRepository.findCategoryByCode(actor.activeCampusId, data.code);
      if (other && other !== before.id) throw errors.conflict("A procedure category with this code already exists.");
    }
    if (data.name !== before.name || data.groupId !== before.groupId) {
      const other = await procedureRepository.findCategoryByName(data.groupId, data.name);
      if (other && other !== before.id) throw errors.conflict("This group already has a category with this name.");
    }
    // A procedure carries its group, so a category that has procedures cannot move to another group.
    if (data.groupId !== before.groupId && (await procedureRepository.countProceduresInCategory(before.id)) > 0) {
      throw errors.validation("This category already has procedures, so it cannot move to another group.");
    }
    if (before.isActive && !data.isActive && (await procedureRepository.countActiveProceduresInCategory(before.id)) > 0) {
      throw errors.conflict("This category still has active procedures. Deactivate them first.");
    }
    try {
      await withTransaction(async (conn) => {
        await procedureRepository.updateCategory(before.id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: "procedure_categories",
          entityId: before.id,
          summary: before.isActive && !data.isActive ? `Procedure category ${before.code} deactivated` : `Procedure category ${before.code} updated`,
          oldValues: categorySnapshot(before),
          newValues: { code: data.code, name: data.name, groupId: data.groupId, isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A procedure category with this code or name already exists.");
      throw error;
    }
  },

  // The "delete" button: deactivates (a category used by procedures and old bills is never removed).
  async deactivateCategory(actor, id) {
    await requirePermission(actor, "CLINIC.PROCCAT.EDIT");
    const before = await loadCategory(actor, id);
    if (!before.isActive) return;
    if ((await procedureRepository.countActiveProceduresInCategory(before.id)) > 0) throw errors.conflict("This category still has active procedures. Deactivate them first.");
    await withTransaction(async (conn) => {
      await procedureRepository.updateCategory(before.id, { ...before, isActive: false, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "procedure_categories",
        entityId: before.id,
        summary: `Procedure category ${before.code} deactivated`,
        oldValues: categorySnapshot(before),
        newValues: { isActive: false },
      });
    });
  },

  // ---- procedures ----
  async listProcedures(actor) {
    await requirePermission(actor, "CLINIC.PROCEDURE.VIEW");
    return procedureRepository.listProcedures(actor.activeCampusId);
  },

  async getProcedure(actor, id) {
    await requirePermission(actor, "CLINIC.PROCEDURE.VIEW");
    return loadProcedure(actor, id);
  },

  // Groups and categories for the procedure form (each category carries its group so the form can narrow the list).
  async procedureFormOptions(actor, { includeCategoryId = null } = {}) {
    await requirePermission(actor, "CLINIC.PROCEDURE.VIEW");
    const [groups, categories] = await Promise.all([clinicMasterRepository.listRows(GROUPS, actor.activeCampusId), procedureRepository.listCategories(actor.activeCampusId)]);
    const keep = categories.find((c) => c.id === Number(includeCategoryId));
    return {
      groups: groups.filter((g) => Number(g.is_active) || keep?.groupId === Number(g.id)).map((g) => ({ id: Number(g.id), name: g.name })),
      categories: categories.filter((c) => c.isActive || c.id === keep?.id).map((c) => ({ id: c.id, name: c.name, groupId: c.groupId })),
    };
  },

  async createProcedure(actor, input) {
    await requirePermission(actor, "CLINIC.PROCEDURE.ADD");
    const data = createProcedureSchema.parse(input);
    await assertLinks(actor, data);
    if (await procedureRepository.findProcedureByCode(actor.activeCampusId, data.code)) throw errors.conflict("A procedure with this code already exists.");
    if (await procedureRepository.findProcedureByName(data.categoryId, data.name)) throw errors.conflict("This category already has a procedure with this name.");
    try {
      return await withTransaction(async (conn) => {
        const id = await procedureRepository.insertProcedure({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "procedures",
          entityId: id,
          summary: `Procedure ${data.code} created`,
          newValues: procedureValues(data),
        });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A procedure with this code or name already exists.");
      throw error;
    }
  },

  // Editing the rate here is how the rate changes. Bills already saved keep the rate they were issued at (bill_lines).
  async updateProcedure(actor, id, input) {
    await requirePermission(actor, "CLINIC.PROCEDURE.EDIT");
    const data = updateProcedureSchema.parse(input);
    const before = await loadProcedure(actor, id);
    await assertLinks(actor, data, { keep: before });
    if (data.code !== before.code) {
      const other = await procedureRepository.findProcedureByCode(actor.activeCampusId, data.code);
      if (other && other !== before.id) throw errors.conflict("A procedure with this code already exists.");
    }
    if (data.name !== before.name || data.categoryId !== before.categoryId) {
      const other = await procedureRepository.findProcedureByName(data.categoryId, data.name);
      if (other && other !== before.id) throw errors.conflict("This category already has a procedure with this name.");
    }
    try {
      await withTransaction(async (conn) => {
        await procedureRepository.updateProcedure(before.id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: "procedures",
          entityId: before.id,
          summary:
            before.isActive && !data.isActive
              ? `Procedure ${before.code} deactivated`
              : before.rate !== data.rate
                ? `Procedure ${before.code} rate changed`
                : `Procedure ${before.code} updated`,
          oldValues: procedureSnapshot(before),
          newValues: { ...procedureValues(data), isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A procedure with this code or name already exists.");
      throw error;
    }
  },

  // The "delete" button: deactivates, so old bills keep their history.
  async deactivateProcedure(actor, id) {
    await requirePermission(actor, "CLINIC.PROCEDURE.EDIT");
    const before = await loadProcedure(actor, id);
    if (!before.isActive) return;
    await withTransaction(async (conn) => {
      await procedureRepository.updateProcedure(before.id, { ...before, isActive: false, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "procedures",
        entityId: before.id,
        summary: `Procedure ${before.code} deactivated`,
        oldValues: procedureSnapshot(before),
        newValues: { isActive: false },
      });
    });
  },
};
