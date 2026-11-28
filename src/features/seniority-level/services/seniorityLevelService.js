import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/seniority-level/repositories/seniorityLevelRepository";
import { createSeniorityLevelSchema, updateSeniorityLevelSchema } from "@/features/seniority-level/validations/seniority-level-validation";

const notFound = () => new AppError("Seniority level not found.", { code: "SENIORITY_LEVEL_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const snapshot = (row) => ({ name: row.name, levelRank: Number(row.level_rank), isActive: isOn(row.is_active) });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "seniority_levels", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicateName = () => errors.conflict("A seniority level with this name already exists.");
const duplicateRank = () => errors.conflict("Another seniority level already has this rank. Ranks must differ so that 'more senior' is always clear.");
const duplicateEither = () => errors.conflict("A seniority level with this name or rank already exists.");

export const seniorityLevelService = {
  async list(actor) {
    await requireCampusWide(actor, "HR.SENIORITY.VIEW");
    return repo.listRows(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.SENIORITY.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // For the designation form and for rules that compare ranks: the caller has already authorized its own user for its own screen.
  async listActive(actor) {
    const rows = await repo.listActive(actor.activeCampusId);
    return rows.map((row) => ({ id: Number(row.id), name: row.name, levelRank: Number(row.level_rank) }));
  },

  // For a module that is about to store a level on its own record (designations). Run it INSIDE that module's transaction: the row
  // is read with a shared lock, so the level cannot be deactivated before that transaction commits. The caller has already
  // authorized its own user; this only proves the level exists in the campus and is active.
  async assertActiveForUse(actor, levelId, conn) {
    const row = await repo.getRowForShare(levelId, conn);
    if (!row || !inCampus(actor, row) || !isOn(row.is_active)) throw errors.validation("Choose an active seniority level.");
  },

  async create(actor, input) {
    const data = createSeniorityLevelSchema.parse(input);
    await requireCampusWide(actor, "HR.SENIORITY.ADD");
    if (await repo.findByName(actor.activeCampusId, data.name)) throw duplicateName();
    if (await repo.findByRank(actor.activeCampusId, data.levelRank)) throw duplicateRank();
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Seniority level: ${data.name} created`, newValues: data });
        return { id, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicateEither();
      throw error;
    }
  },

  // The row is locked FOR UPDATE and every check runs in the same transaction, so two administrators cannot leave a name or rank
  // clash. A designation being saved holds a shared lock on the level (assertActiveForUse), so this update waits for it and then
  // counts it: a level cannot be deactivated under a designation that is being given that level.
  async update(actor, id, input) {
    const data = updateSeniorityLevelSchema.parse(input);
    await requireCampusWide(actor, "HR.SENIORITY.EDIT");
    try {
      await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || !inCampus(actor, row)) throw notFound();
        const before = snapshot(row);
        if (before.isActive && !data.isActive && (await repo.countDesignations(id, { onlyActive: true }, conn)) > 0) {
          throw errors.conflict("Designations still use this level. Change them first.");
        }
        if (data.name !== before.name) {
          const same = await repo.findByName(actor.activeCampusId, data.name, conn);
          if (same && Number(same.id) !== Number(id)) throw duplicateName();
        }
        if (data.levelRank !== before.levelRank) {
          const same = await repo.findByRank(actor.activeCampusId, data.levelRank, conn);
          if (same && Number(same.id) !== Number(id)) throw duplicateRank();
        }
        await repo.updateRow(id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Seniority level: ${row.name} deactivated` : `Seniority level: ${row.name} updated`,
          oldValues: before,
          newValues: data,
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicateEither();
      throw error;
    }
  },
};
