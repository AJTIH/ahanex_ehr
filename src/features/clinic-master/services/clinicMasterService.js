import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { getClinicMaster } from "@/features/clinic-master/constants/clinic-masters";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import { createClinicMasterSchema, updateClinicMasterSchema } from "@/features/clinic-master/validations/clinic-master-validation";

const notFound = () => new AppError("Record not found.", { code: "CLINIC_MASTER_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// An unknown list name is treated like a missing record, never passed on to SQL.
function masterOf(key) {
  const master = getClinicMaster(key);
  if (!master) throw notFound();
  return master;
}

// A row of another campus does not exist as far as this user is concerned.
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const snapshot = (row) => ({ code: row.code, name: row.name, flag: Boolean(Number(row.flag)), choice: row.choice ?? null, departmentId: row.department_id == null ? null : Number(row.department_id), specialityId: row.speciality_id == null ? null : Number(row.speciality_id), amount: row.amount == null ? null : Number(row.amount), isActive: Boolean(Number(row.is_active)) });

// The value of a master's one-of-many choice: one of its options (the default when none is sent); null for a master without one.
function resolveChoice(master, value) {
  if (!master.choice) return null;
  const picked = value ?? master.choice.default;
  if (!master.choice.options.some((o) => o.value === picked)) throw errors.validation(`Choose the ${master.choice.label.toLowerCase()}.`);
  return picked;
}

// These lists belong to the whole campus, so their rights are campus-wide only.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function assertFree(master, campusId, data, exceptId = null) {
  const sameCode = await clinicMasterRepository.findByCode(master, campusId, data.code);
  if (sameCode && Number(sameCode.id) !== Number(exceptId)) throw errors.conflict(`A ${master.singular} with this code already exists.`);
  const sameName = await clinicMasterRepository.findByName(master, campusId, data.name);
  if (sameName && Number(sameName.id) !== Number(exceptId)) throw errors.conflict(`A ${master.singular} with this name already exists.`);
}

// A master with a department link needs a department of this campus; a new choice must be in use (an unchanged, since-deactivated one is kept).
// Returns the department id to store (null for a master without the link).
async function resolveDepartment(actor, master, data, keepId = null) {
  if (!master.department) return null;
  if (!data.departmentId) throw errors.validation("Choose the department.");
  const department = await clinicMasterRepository.getDepartmentOfCampus(actor.activeCampusId, data.departmentId);
  if (!department) throw errors.validation("Choose a valid department.");
  if (!department.isActive && department.id !== keepId) throw errors.validation("This department is no longer in use. Choose another.");
  return department.id;
}

// The same for a master with a speciality link (Specializations).
async function resolveSpeciality(actor, master, data, keepId = null) {
  if (!master.speciality) return null;
  if (!data.specialityId) throw errors.validation("Choose the speciality.");
  const speciality = await clinicMasterRepository.getSpecialityOfCampus(actor.activeCampusId, data.specialityId);
  if (!speciality) throw errors.validation("Choose a valid speciality.");
  if (!speciality.isActive && speciality.id !== keepId) throw errors.validation("This speciality is no longer in use. Choose another.");
  return speciality.id;
}

export const clinicMasterService = {
  // The specialities for the dropdown of a master that has a speciality link ([] for the others). Needs the View right of the master.
  async specialityChoices(actor, key) {
    const master = masterOf(key);
    if (!master.speciality) return [];
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    return clinicMasterRepository.listSpecialityChoices(actor.activeCampusId);
  },

  // The departments for the dropdown of a master that has a department link ([] for the others). Needs the View right of the master.
  async departmentChoices(actor, key) {
    const master = masterOf(key);
    if (!master.department) return [];
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    return clinicMasterRepository.listDepartmentChoices(actor.activeCampusId);
  },

  async list(actor, key) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    return clinicMasterRepository.listRows(master, actor.activeCampusId);
  },

  async get(actor, key, id) {
    const master = masterOf(key);
    await requireCampusWide(actor, `${master.permission}.VIEW`);
    const row = await clinicMasterRepository.getRow(master, id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  async create(actor, key, input) {
    const master = masterOf(key);
    const data = createClinicMasterSchema.parse(input);
    await requireCampusWide(actor, `${master.permission}.ADD`);
    const flag = master.flag ? data.flag : false;
    const choice = resolveChoice(master, data.choice);
    const amount = master.amount ? data.amount : null;
    const departmentId = await resolveDepartment(actor, master, data);
    const specialityId = await resolveSpeciality(actor, master, data);
    await assertFree(master, actor.activeCampusId, data);
    try {
      return await withTransaction(async (conn) => {
        const id = await clinicMasterRepository.insertRow(master, { ...data, flag, choice, amount, departmentId, specialityId, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: master.table,
          entityId: id,
          summary: `${master.title}: ${data.code} created`,
          newValues: { code: data.code, name: data.name, flag, choice, amount, departmentId, specialityId },
        });
        return { id, code: data.code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict(`A ${master.singular} with this code or name already exists.`);
      throw error;
    }
  },

  // Nothing points at these rows yet, so deactivating is always allowed. Once patients use a category or relationship,
  // deactivating only hides it from new entries (existing patients keep it); no in-use check is needed.
  async update(actor, key, id, input) {
    const master = masterOf(key);
    const data = updateClinicMasterSchema.parse(input);
    await requireCampusWide(actor, `${master.permission}.EDIT`);
    const row = await clinicMasterRepository.getRow(master, id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const before = snapshot(row);
    const flag = master.flag ? data.flag : false;
    const choice = resolveChoice(master, data.choice);
    const amount = master.amount ? data.amount : null;
    const departmentId = await resolveDepartment(actor, master, data, before.departmentId);
    const specialityId = await resolveSpeciality(actor, master, data, before.specialityId);
    if (data.code !== before.code || data.name !== before.name) await assertFree(master, actor.activeCampusId, data, id);

    try {
      await withTransaction(async (conn) => {
        await clinicMasterRepository.updateRow(master, id, { ...data, flag, choice, amount, departmentId, specialityId, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: master.table,
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `${master.title}: ${row.code} deactivated` : `${master.title}: ${row.code} updated`,
          oldValues: before,
          newValues: { code: data.code, name: data.name, flag, choice, amount, departmentId, specialityId, isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict(`A ${master.singular} with this code or name already exists.`);
      throw error;
    }
  },
};
