import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/shift/repositories/shiftRepository";
import * as departmentRepository from "@/features/department/repositories/departmentRepository";
import { saveShiftDepartmentsSchema, shiftSchema, updateShiftSchema } from "@/features/shift/validations/shift-validation";

const notFound = () => new AppError("Shift not found.", { code: "SHIFT_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const snapshot = (row) => ({
  name: row.name,
  kind: row.kind,
  startTime: row.start_time ?? null,
  endTime: row.end_time ?? null,
  crossesMidnight: isOn(row.crosses_midnight),
  breakStart: row.break_start ?? null,
  breakEnd: row.break_end ?? null,
  inWindowStart: row.in_window_start ?? null,
  inWindowEnd: row.in_window_end ?? null,
  outWindowStart: row.out_window_start ?? null,
  outWindowEnd: row.out_window_end ?? null,
  isNightShift: isOn(row.is_night_shift),
  isActive: isOn(row.is_active),
});
// Every department of the campus, active or not (a department deactivated later stays mapped). The department repository is the only reader.
const ALL_DEPARTMENTS = { sql: "1 = 1", params: [] };

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "shifts", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicateCode = () => errors.conflict("A shift with this code already exists.");
const staleDepartments = () => errors.conflict("The departments were changed by someone else. Reload and try again.");

export const shiftService = {
  // A bounded page (rule 16): pageSize is clamped to 1..200, search matches the code or the name.
  async list(actor, { page = 1, pageSize = 100, search = "" } = {}) {
    await requireCampusWide(actor, "HR.SHIFT.VIEW");
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 100, 1), 200);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const term = String(search ?? "").trim().slice(0, 100);
    const [items, total] = await Promise.all([
      repo.listRows(actor.activeCampusId, { search: term, limit: size, offset: (current - 1) * size }),
      repo.countRows(actor.activeCampusId, { search: term }),
    ]);
    return { items, total, page: current, pageSize: size };
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.SHIFT.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // For the later attendance / roster modules: the caller has already authorized its own user for its own screen.
  async listActive(actor) {
    const rows = await repo.listActive(actor.activeCampusId);
    return rows.map((row) => ({ id: Number(row.id), code: row.code, ...snapshot(row) }));
  },

  async create(actor, input) {
    await requireCampusWide(actor, "HR.SHIFT.ADD");
    const data = shiftSchema.parse(input);
    if (await repo.findByCode(actor.activeCampusId, data.code)) throw duplicateCode();
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Shift: ${data.code} created`, newValues: data });
        return { id, code: data.code, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicateCode();
      throw error;
    }
  },

  // The row is locked FOR UPDATE and the checks run in the same transaction. The code never changes.
  async update(actor, id, input) {
    await requireCampusWide(actor, "HR.SHIFT.EDIT");
    const data = updateShiftSchema.parse(input);
    await withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      const before = snapshot(row);
      await repo.updateRow(id, { ...data, updatedBy: actor.id }, conn);
      const changed = Object.keys(before).filter((field) => before[field] !== data[field]);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(id),
        summary: before.isActive && !data.isActive ? `Shift: ${row.code} deactivated` : `Shift: ${row.code} updated`,
        oldValues: Object.fromEntries(changed.map((field) => [field, before[field]])),
        newValues: Object.fromEntries(changed.map((field) => [field, data[field]])),
      });
    });
  },

  // Deactivating keeps the department matrix (it is not touched); reactivating brings the shift back as it was.
  async setActive(actor, id, isActive) {
    await requireCampusWide(actor, "HR.SHIFT.EDIT");
    const wanted = Boolean(isActive);
    await withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      if (isOn(row.is_active) === wanted) return;
      await repo.setActive(id, wanted, actor.id, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Shift: ${row.code} ${wanted ? "reactivated" : "deactivated"}`,
        oldValues: { isActive: !wanted },
        newValues: { isActive: wanted },
      });
    });
  },

  // Every department of the campus (active or not) with the ones this shift is approved for, and the stale-save token: the change
  // time of the shift row, which a save moves forward.
  async getDepartments(actor, id) {
    await requireCampusWide(actor, "HR.SHIFT.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const [departments, selected] = await Promise.all([departmentRepository.listDepartments(ALL_DEPARTMENTS, actor.activeCampusId), repo.listDepartmentIds(id)]);
    return {
      shift: { id: Number(row.id), code: row.code, name: row.name },
      updatedAt: row.updated_token,
      departmentIds: selected,
      departments: departments.map((d) => ({ id: Number(d.id), name: d.name, code: d.code, organizationName: d.organization_name, isActive: isOn(d.is_active) })),
    };
  },

  // Replaces the shift's approved departments in one transaction (the difference is deleted and inserted, so unchanged rows stay).
  // Only departments of the actor's campus, active or not. Stale-save protection: expectedUpdatedAt must equal the shift row's current
  // token (read under FOR UPDATE), otherwise nothing is written. The audit row holds the added and removed department ids.
  async saveDepartments(actor, id, input) {
    await requireCampusWide(actor, "HR.SHIFT.EDIT");
    const data = saveShiftDepartmentsSchema.parse(input);
    const campusDepartments = await departmentRepository.listDepartments(ALL_DEPARTMENTS, actor.activeCampusId);
    const allowed = new Set(campusDepartments.map((d) => Number(d.id)));
    if (data.departmentIds.some((departmentId) => !allowed.has(departmentId))) throw errors.validation("Choose only departments of this campus.");

    return withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      if (row.updated_token !== data.expectedUpdatedAt) throw staleDepartments();

      const current = await repo.listDepartmentIds(id, conn);
      const wanted = new Set(data.departmentIds);
      const have = new Set(current);
      const added = data.departmentIds.filter((departmentId) => !have.has(departmentId));
      const removed = current.filter((departmentId) => !wanted.has(departmentId));
      if (added.length === 0 && removed.length === 0) return { updatedAt: row.updated_token, changed: 0 };

      await repo.deleteDepartments(id, removed, conn);
      await repo.insertDepartments(id, added, actor.id, conn);
      const updatedAt = await repo.bumpToken(id, actor.id, conn);
      await audit(actor, conn, {
        entityType: "department_shifts",
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Shift: ${row.code} departments changed (${added.length} added, ${removed.length} removed)`,
        oldValues: { removedDepartmentIds: removed },
        newValues: { addedDepartmentIds: added },
      });
      return { updatedAt, changed: added.length + removed.length };
    });
  },
};
