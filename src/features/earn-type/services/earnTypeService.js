import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/earn-type/repositories/earnTypeRepository";
import { createEarnTypeSchema, updateEarnTypeSchema } from "@/features/earn-type/validations/earn-type-validation";

const notFound = () => new AppError("Earn type not found.", { code: "EARN_TYPE_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const snapshot = (row) => ({ name: row.name, kind: row.kind, isActive: isOn(row.is_active) });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "earn_types", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicate = () => errors.conflict("An earn type with this name already exists.");

export const earnTypeService = {
  async list(actor) {
    await requireCampusWide(actor, "HR.EARNTYPE.VIEW");
    return repo.listRows(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.EARNTYPE.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // For the pay head form: the caller has already authorized its own user for its own screen.
  async listActive(actor) {
    return repo.listActive(actor.activeCampusId);
  },

  async create(actor, input) {
    const data = createEarnTypeSchema.parse(input);
    await requireCampusWide(actor, "HR.EARNTYPE.ADD");
    if (await repo.findByName(actor.activeCampusId, data.name)) throw duplicate();
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Earn type: ${data.name} created`, newValues: data });
        return { id, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },

  // The kind of an earn type that has pay heads never changes (their treatment flags depend on it), and one with active heads is not deactivated.
  // The row is locked FOR UPDATE and every check runs in the same transaction: a head inserted meanwhile waits on its foreign key.
  async update(actor, id, input) {
    const data = updateEarnTypeSchema.parse(input);
    await requireCampusWide(actor, "HR.EARNTYPE.EDIT");
    try {
      await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || !inCampus(actor, row)) throw notFound();
        const before = snapshot(row);
        if (data.kind !== before.kind && (await repo.countHeads(id, {}, conn)) > 0) throw errors.conflict("The kind cannot change because pay heads already use this earn type.");
        if (before.isActive && !data.isActive && (await repo.countHeads(id, { onlyActive: true }, conn)) > 0) throw errors.conflict("Active pay heads still use this earn type. Deactivate them first.");
        if (data.name !== before.name) {
          const same = await repo.findByName(actor.activeCampusId, data.name, conn);
          if (same && Number(same.id) !== Number(id)) throw duplicate();
        }
        await repo.updateRow(id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Earn type: ${row.name} deactivated` : `Earn type: ${row.name} updated`,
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
