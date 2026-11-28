import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/pay-head/repositories/payHeadRepository";
import { TREATMENT_FLAGS, noTreatment } from "@/features/pay-head/constants/treatments";
import { createPayHeadSchema, updatePayHeadSchema } from "@/features/pay-head/validations/pay-head-validation";

const notFound = () => new AppError("Pay head not found.", { code: "PAY_HEAD_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const flagsOf = (row) => Object.fromEntries(TREATMENT_FLAGS.map((flag) => [flag.key, isOn(row[flag.column])]));
const snapshot = (row) => ({ name: row.name, earnTypeId: Number(row.earn_type_id), nature: row.nature, ...flagsOf(row), isActive: isOn(row.is_active) });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "pay_heads", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicate = () => errors.conflict("A pay head with this name already exists.");

// The earn type must exist in the campus; it must be active unless the head already sits under it (a head under a deactivated earn type can still be saved).
async function loadEarnType(actor, earnTypeId, { mustBeActive }, conn) {
  const type = await repo.getEarnType(earnTypeId, conn);
  if (!type || Number(type.campus_id) !== Number(actor.activeCampusId) || (mustBeActive && !isOn(type.is_active))) throw errors.validation("Choose an active earn type.");
  return type;
}

// The treatment applies to an earning head only: a deduction head stores every flag as 0, whatever was sent.
const treatmentFor = (type, data) => (type.kind === "DEDUCTION" ? noTreatment() : Object.fromEntries(TREATMENT_FLAGS.map((flag) => [flag.key, Boolean(data[flag.key])])));

export const payHeadService = {
  async list(actor) {
    await requireCampusWide(actor, "HR.PAYHEAD.VIEW");
    return repo.listRows(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.PAYHEAD.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // For the wages screens: the caller has already authorized its own user for its own screen.
  async listActive(actor) {
    return repo.listActive(actor.activeCampusId);
  },

  // One active head of the actor's campus, or null. No permission check: the wage service has authorized the caller.
  async findActive(actor, id) {
    const row = await repo.getRow(id);
    return row && inCampus(actor, row) && isOn(row.is_active) ? row : null;
  },

  async create(actor, input) {
    const data = createPayHeadSchema.parse(input);
    await requireCampusWide(actor, "HR.PAYHEAD.ADD");
    const type = await loadEarnType(actor, data.earnTypeId, { mustBeActive: true });
    if (await repo.findByName(actor.activeCampusId, data.name)) throw duplicate();
    const values = { ...data, ...treatmentFor(type, data) };
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...values, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Pay head: ${data.name} created`, newValues: values });
        return { id, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },

  // A head that has pay lines never moves to an earn type of the other kind (its treatment would no longer make sense).
  // The head row is locked FOR UPDATE and every check runs in the same transaction: a pay line inserted meanwhile waits on its foreign key.
  async update(actor, id, input) {
    const data = updatePayHeadSchema.parse(input);
    await requireCampusWide(actor, "HR.PAYHEAD.EDIT");
    try {
      await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || !inCampus(actor, row)) throw notFound();
        const before = snapshot(row);
        const type = await loadEarnType(actor, data.earnTypeId, { mustBeActive: data.earnTypeId !== before.earnTypeId }, conn);
        if (type.kind !== row.kind && (await repo.countLines(id, conn)) > 0) throw errors.conflict("This pay head has pay lines, so it cannot move to an earn type of the other kind.");
        if (data.name !== before.name) {
          const same = await repo.findByName(actor.activeCampusId, data.name, conn);
          if (same && Number(same.id) !== Number(id)) throw duplicate();
        }
        const values = { ...data, ...treatmentFor(type, data) };
        await repo.updateRow(id, { ...values, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Pay head: ${row.name} deactivated` : `Pay head: ${row.name} updated`,
          oldValues: before,
          newValues: values,
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },
};
