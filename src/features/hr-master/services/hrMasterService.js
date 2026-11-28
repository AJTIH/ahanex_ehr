import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { HR_MASTERS, getHrMaster, childMastersOf } from "@/features/hr-master/constants/hr-masters";
import * as hrMasterRepository from "@/features/hr-master/repositories/hrMasterRepository";
import { createHrMasterSchema, updateHrMasterSchema } from "@/features/hr-master/validations/hr-master-validation";

const notFound = () => new AppError("Record not found.", { code: "HR_MASTER_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// An unknown list name is treated like a missing record, never passed on to SQL.
function masterOf(key) {
  const master = getHrMaster(key);
  if (!master) throw notFound();
  return master;
}

// A row of another campus does not exist as far as this user is concerned.
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isActive = (row) => Boolean(Number(row.is_active));
const snapshot = (row) => ({ name: row.name, parentId: row.parent_id === null ? null : Number(row.parent_id), extra: row.extra ?? null, isActive: isActive(row) });

// These lists belong to the whole campus, so their rights are campus-wide only.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const alreadyExists = (master) => errors.conflict(`A ${master.singular} with this name already exists${master.parent ? ` under this ${master.parent.label.toLowerCase()}` : ""}.`);

// The parent (when the list has one) must exist in this campus and be active; the extra text must match its pattern.
async function checkShape(actor, master, data, { mustBeActive = true } = {}) {
  let parentId = null;
  if (master.parent) {
    if (!data.parentId) throw errors.validation(`Choose a ${master.parent.label.toLowerCase()}.`);
    const parent = await hrMasterRepository.getRow(HR_MASTERS[master.parent.key], data.parentId);
    if (!parent || !inCampus(actor, parent)) throw errors.validation(`Choose a ${master.parent.label.toLowerCase()}.`);
    if (mustBeActive && !isActive(parent)) throw errors.validation(`That ${master.parent.label.toLowerCase()} is inactive. Choose an active one.`);
    parentId = Number(data.parentId);
  }
  let extra = null;
  if (master.extra && data.extra) {
    if (!master.extra.pattern.test(data.extra)) throw errors.validation(master.extra.message);
    extra = data.extra;
  }
  return { parentId, extra };
}

export const hrMasterService = {
  async list(actor, key) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    return hrMasterRepository.listRows(master, actor.activeCampusId);
  },

  // For the option lists of another screen (the profile form, ...): the caller has already authorized its own user for its own
  // screen, as with employmentCategoryService.listActiveByStages. Active rows of the actor's campus only, plus the rows of `includeIds`
  // (values the screen already stores) even when deactivated since; those carry inactive: true.
  async listActive(actor, key, { includeIds = [] } = {}) {
    const master = masterOf(key);
    const rows = await hrMasterRepository.listActiveRows(master, actor.activeCampusId, includeIds);
    return rows.map((row) => ({ id: Number(row.id), name: row.name, parentId: row.parent_id === null || row.parent_id === undefined ? null : Number(row.parent_id), inactive: !Number(row.is_active) }));
  },

  async get(actor, key, id) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    const row = await hrMasterRepository.getRow(master, id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // The rows a parent can be chosen from, for the add / edit form of a list that has a parent.
  async parentOptions(actor, key) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    return hrMasterRepository.listParentOptions(master, actor.activeCampusId);
  },

  async create(actor, key, input) {
    const master = masterOf(key);
    const data = createHrMasterSchema.parse(input);
    await requireCampusWide(actor, `${master.permission}.ADD`);
    const { parentId, extra } = await checkShape(actor, master, data);
    if (await hrMasterRepository.findByName(master, actor.activeCampusId, data.name, parentId)) throw alreadyExists(master);
    try {
      return await withTransaction(async (conn) => {
        const id = await hrMasterRepository.insertRow(master, { name: data.name, parentId, extra, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: master.table,
          entityId: id,
          summary: `${master.title}: ${data.name} created`,
          newValues: { name: data.name, parentId, extra },
        });
        return { id, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw alreadyExists(master);
      throw error;
    }
  },

  // A row that still has active children cannot be deactivated (a state with active districts, ...).
  async update(actor, key, id, input) {
    const master = masterOf(key);
    const data = updateHrMasterSchema.parse(input);
    await requireCampusWide(actor, `${master.permission}.EDIT`);
    const row = await hrMasterRepository.getRow(master, id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const before = snapshot(row);
    // An inactive parent is only refused when the row is moved under it or switched back on; renaming a row that already sits there is fine.
    const movesOrReactivates = Number(data.parentId ?? 0) !== Number(before.parentId ?? 0) || (data.isActive && !before.isActive);
    const { parentId, extra } = await checkShape(actor, master, data, { mustBeActive: movesOrReactivates });
    if (data.name !== before.name || parentId !== before.parentId) {
      const same = await hrMasterRepository.findByName(master, actor.activeCampusId, data.name, parentId);
      if (same && Number(same.id) !== Number(id)) throw alreadyExists(master);
    }
    if (before.isActive && !data.isActive && childMastersOf(master).length) {
      if ((await hrMasterRepository.countActiveChildren(master, id)) > 0) {
        const children = childMastersOf(master).map((child) => child.plural).join(" or ");
        throw errors.conflict(`Deactivate or move its ${children} first.`);
      }
    }

    try {
      await withTransaction(async (conn) => {
        await hrMasterRepository.updateRow(master, id, { name: data.name, parentId, extra, isActive: data.isActive, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: master.table,
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `${master.title}: ${row.name} deactivated` : `${master.title}: ${row.name} updated`,
          oldValues: before,
          newValues: { name: data.name, parentId, extra, isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw alreadyExists(master);
      throw error;
    }
  },
};
