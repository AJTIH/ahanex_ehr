import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/employment-category/repositories/employmentCategoryRepository";
import { createEmploymentCategorySchema, updateEmploymentCategorySchema } from "@/features/employment-category/validations/employment-category-validation";

const notFound = () => new AppError("Employment category not found.", { code: "EMPLOYMENT_CATEGORY_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const snapshot = (row) => ({
  name: row.name,
  stage: row.stage,
  termMonths: row.term_months === null ? null : Number(row.term_months),
  maxTotalMonths: row.max_total_months === null ? null : Number(row.max_total_months),
  hasProbation: isOn(row.has_probation),
  isPfEsiEligible: isOn(row.is_pf_esi_eligible),
  isActive: isOn(row.is_active),
});

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "employment_categories", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicate = () => errors.conflict("An employment category with this name already exists.");

export const employmentCategoryService = {
  async list(actor) {
    await requireCampusWide(actor, "HR.CATEGORY.VIEW");
    return repo.listRows(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.CATEGORY.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // For the term dialogs: the caller has already authorized its own user for its own screen.
  async listActiveByStages(actor, stages) {
    return repo.listActiveByStages(actor.activeCampusId, stages);
  },

  async create(actor, input) {
    const data = createEmploymentCategorySchema.parse(input);
    await requireCampusWide(actor, "HR.CATEGORY.ADD");
    if (await repo.findByName(actor.activeCampusId, data.name)) throw duplicate();
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Employment category: ${data.name} created`, newValues: data });
        return { id, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },

  // The stage of a category that terms already use never changes, and a category with ACTIVE terms is not deactivated.
  // The row is locked FOR UPDATE and every check runs in the same transaction: a term inserted meanwhile takes a shared lock
  // on this row (foreign key), so it waits and the checks cannot go stale.
  async update(actor, id, input) {
    const data = updateEmploymentCategorySchema.parse(input);
    await requireCampusWide(actor, "HR.CATEGORY.EDIT");
    try {
      await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || !inCampus(actor, row)) throw notFound();
        const before = snapshot(row);
        const termsUse = (options) => repo.countTerms(id, options, conn);
        if (data.stage !== before.stage && (await termsUse()) > 0) throw errors.conflict("The stage cannot change because employees already have terms in this category.");
        // The post-retirement cap counts the months of a category's terms; changing them later would rewrite the past.
        if ((data.termMonths !== before.termMonths || data.maxTotalMonths !== before.maxTotalMonths) && (await termsUse()) > 0) {
          throw errors.conflict("The term length and the total limit cannot change because employees already have terms in this category. Add a new category instead.");
        }
        if (before.isActive && !data.isActive && (await termsUse({ onlyActive: true })) > 0) throw errors.conflict("Employees are still in this category. Move them first.");
        if (data.name !== before.name) {
          const same = await repo.findByName(actor.activeCampusId, data.name, conn);
          if (same && Number(same.id) !== Number(id)) throw duplicate();
        }
        await repo.updateRow(id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Employment category: ${row.name} deactivated` : `Employment category: ${row.name} updated`,
          oldValues: before,
          newValues: data,
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },
};
