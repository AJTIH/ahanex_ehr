import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { getDocMaster } from "@/features/doc-master/constants/doc-masters";
import * as docMasterRepository from "@/features/doc-master/repositories/docMasterRepository";
import { createDocMasterSchema, updateDocMasterSchema } from "@/features/doc-master/validations/doc-master-validation";

const notFound = () => new AppError("Record not found.", { code: "DOC_MASTER_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// An unknown list name is treated like a missing record, never passed on to SQL.
function masterOf(key) {
  const master = getDocMaster(key);
  if (!master) throw notFound();
  return master;
}

// A row of another campus does not exist as far as this user is concerned.
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const snapshot = (row) => ({ code: row.code, name: row.name, flag: Boolean(Number(row.flag)), isActive: Boolean(Number(row.is_active)) });

// These lists belong to the whole campus, so their rights are campus-wide only.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function assertFree(master, campusId, data, exceptId = null) {
  const sameCode = await docMasterRepository.findByCode(master, campusId, data.code);
  if (sameCode && Number(sameCode.id) !== Number(exceptId)) throw errors.conflict(`A ${master.singular} with this code already exists.`);
  const sameName = await docMasterRepository.findByName(master, campusId, data.name);
  if (sameName && Number(sameName.id) !== Number(exceptId)) throw errors.conflict(`A ${master.singular} with this name already exists.`);
}

export const docMasterService = {
  async list(actor, key) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    return docMasterRepository.listRows(master, actor.activeCampusId);
  },

  async get(actor, key, id) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    const row = await docMasterRepository.getRow(master, id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  async create(actor, key, input) {
    const master = masterOf(key);
    const data = createDocMasterSchema.parse(input);
    await requireCampusWide(actor, `${master.permission}.ADD`);
    const flag = master.flag ? data.flag : false;
    await assertFree(master, actor.activeCampusId, data);
    try {
      return await withTransaction(async (conn) => {
        const id = await docMasterRepository.insertRow(master, { ...data, flag, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: master.table,
          entityId: id,
          summary: `${master.title}: ${data.code} created`,
          newValues: { code: data.code, name: data.name, flag },
        });
        return { id, code: data.code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict(`A ${master.singular} with this code or name already exists.`);
      throw error;
    }
  },

  // Nothing points at these rows yet, so deactivating is always allowed. When documents exist, refuse to deactivate a
  // row that active documents still use (the document slice adds that check).
  async update(actor, key, id, input) {
    const master = masterOf(key);
    const data = updateDocMasterSchema.parse(input);
    await requireCampusWide(actor, `${master.permission}.EDIT`);
    const row = await docMasterRepository.getRow(master, id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const before = snapshot(row);
    const flag = master.flag ? data.flag : false;
    if (data.code !== before.code || data.name !== before.name) await assertFree(master, actor.activeCampusId, data, id);

    try {
      await withTransaction(async (conn) => {
        await docMasterRepository.updateRow(master, id, { ...data, flag, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: master.table,
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `${master.title}: ${row.code} deactivated` : `${master.title}: ${row.code} updated`,
          oldValues: before,
          newValues: { code: data.code, name: data.name, flag, isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict(`A ${master.singular} with this code or name already exists.`);
      throw error;
    }
  },
};
