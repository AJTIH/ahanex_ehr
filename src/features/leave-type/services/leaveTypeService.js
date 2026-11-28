import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/leave-type/repositories/leaveTypeRepository";
import * as ledgerRepository from "@/features/leave-balance/repositories/leaveLedgerRepository";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { STAGES } from "@/features/employment-category/constants/stages";
import { isEmptyEntitlement, leaveTypeSchema, saveEntitlementsSchema, updateLeaveTypeSchema } from "@/features/leave-type/validations/leave-type-validation";

const notFound = () => new AppError("Leave type not found.", { code: "LEAVE_TYPE_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const numberOrNull = (value) => (value === null || value === undefined ? null : Number(value));
const snapshot = (row) => ({
  name: row.name,
  isPaid: isOn(row.is_paid),
  halfDayAllowed: isOn(row.half_day_allowed),
  countsForWeeklyOff: isOn(row.counts_for_weekly_off),
  genderRestriction: row.gender_restriction,
  doctorsOnly: isOn(row.doctors_only),
  yearBasis: row.year_basis ?? "COMMON_DATE",
  exemptFromDayLimits: isOn(row.exempt_from_day_limits),
  requiresDirector: isOn(row.requires_director),
  attendanceCode: row.attendance_code ?? null,
  halfDayCode: row.half_day_code ?? null,
  halfDayNoPunchCode: row.half_day_no_punch_code ?? null,
  isActive: isOn(row.is_active),
});
// What a screen and a caller see of one stored entitlement.
const entitlementShape = (row) => ({
  employmentCategoryId: Number(row.employment_category_id),
  daysPerYear: Number(row.days_per_year),
  creditMode: row.credit_mode,
  minServiceMonths: Number(row.min_service_months),
  maxBalance: numberOrNull(row.max_balance),
  lapsesAtYearEnd: isOn(row.lapses_at_year_end),
  excludesEsi: isOn(row.excludes_esi),
  note: row.note ?? null,
});
const EMPTY_ENTITLEMENT = { daysPerYear: 0, creditMode: "NONE", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: false, excludesEsi: false, note: null };
const VALUE_FIELDS = ["daysPerYear", "creditMode", "minServiceMonths", "maxBalance", "lapsesAtYearEnd", "excludesEsi"];

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "leave_types", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicateCode = () => errors.conflict("A leave type with this code already exists.");
const duplicateName = () => errors.conflict("A leave type with this name already exists.");
const duplicateEither = () => errors.conflict("A leave type with this code or name already exists.");
const staleEntitlements = () => errors.conflict("The entitlements were changed by someone else. Reload and try again.");
// The credit keys of a leave type depend on its year basis: once the type has ledger rows, changing it would credit months twice.
export const YEAR_BASIS_LOCKED_MESSAGE = "The year basis cannot be changed after credits have been posted for this leave type.";

export const leaveTypeService = {
  // A bounded page (rule 16): pageSize is clamped to 1..200, search matches the code or the name.
  async list(actor, { page = 1, pageSize = 100, search = "" } = {}) {
    await requireCampusWide(actor, "HR.LEAVETYPE.VIEW");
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
    await requireCampusWide(actor, "HR.LEAVETYPE.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  // For the later leave modules: the caller has already authorized its own user for its own screen.
  async listActive(actor) {
    const rows = await repo.listActive(actor.activeCampusId);
    return rows.map((row) => ({ id: Number(row.id), code: row.code, name: row.name, ...snapshot(row) }));
  },

  async create(actor, input) {
    await requireCampusWide(actor, "HR.LEAVETYPE.ADD");
    const data = leaveTypeSchema.parse(input);
    if (await repo.findByCode(actor.activeCampusId, data.code)) throw duplicateCode();
    if (await repo.findByName(actor.activeCampusId, data.name)) throw duplicateName();
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Leave type: ${data.code} created`, newValues: data });
        return { id, code: data.code, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicateEither();
      throw error;
    }
  },

  // The row is locked FOR UPDATE and the checks run in the same transaction. The code never changes.
  async update(actor, id, input) {
    await requireCampusWide(actor, "HR.LEAVETYPE.EDIT");
    const data = updateLeaveTypeSchema.parse(input);
    try {
      await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || !inCampus(actor, row)) throw notFound();
        const before = snapshot(row);
        if (data.yearBasis !== undefined && data.yearBasis !== before.yearBasis && (await ledgerRepository.hasEntriesForLeaveType(Number(id), conn))) {
          throw errors.validation(YEAR_BASIS_LOCKED_MESSAGE, { yearBasis: [YEAR_BASIS_LOCKED_MESSAGE] });
        }
        if (data.name !== before.name) {
          const same = await repo.findByName(actor.activeCampusId, data.name, conn);
          if (same && Number(same.id) !== Number(id)) throw duplicateName();
        }
        await repo.updateRow(id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Leave type: ${row.code} deactivated` : `Leave type: ${row.code} updated`,
          oldValues: before,
          newValues: data,
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicateName();
      throw error;
    }
  },

  // Deactivating keeps the entitlements (they are not touched); reactivating brings the type back as it was.
  async setActive(actor, id, isActive) {
    await requireCampusWide(actor, "HR.LEAVETYPE.EDIT");
    const wanted = Boolean(isActive);
    await withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      if (isOn(row.is_active) === wanted) return;
      await repo.setActive(id, wanted, actor.id, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Leave type: ${row.code} ${wanted ? "reactivated" : "deactivated"}`,
        oldValues: { isActive: !wanted },
        newValues: { isActive: wanted },
      });
    });
  },

  // One row per ACTIVE employment category of the campus (a category with no stored rule shows the empty default), and the stale-save
  // token: the change time of the leave type row, which a save moves forward.
  async getEntitlements(actor, id) {
    await requireCampusWide(actor, "HR.LEAVETYPE.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const [categories, stored] = await Promise.all([employmentCategoryService.listActiveByStages(actor, STAGES), repo.listEntitlements(id)]);
    const byCategory = new Map(stored.map((entry) => [Number(entry.employment_category_id), entitlementShape(entry)]));
    return {
      leaveType: { id: Number(row.id), code: row.code, name: row.name },
      updatedAt: row.updated_token,
      rows: categories.map((category) => ({
        employmentCategoryId: Number(category.id),
        categoryName: category.name,
        stage: category.stage,
        ...EMPTY_ENTITLEMENT,
        ...(byCategory.get(Number(category.id)) ?? {}),
      })),
    };
  },

  // The category-centred view of the same data (the "Leave by category" screen): one row per ACTIVE leave type of the campus, in code order, with the
  // rule this category has for it (null = not allowed) and the type's stale-save token. Three queries however many types there are. Writes go through
  // saveEntitlements, one leave type at a time - this is a read only.
  async getCategoryMatrix(actor, employmentCategoryId) {
    await requireCampusWide(actor, "HR.LEAVETYPE.VIEW");
    const categoryId = Number(employmentCategoryId);
    const categories = await employmentCategoryService.listActiveByStages(actor, STAGES);
    const category = categories.find((entry) => Number(entry.id) === categoryId);
    if (!category) throw errors.notFound("Employment category not found.");
    const [types, stored] = await Promise.all([repo.listActiveWithTokens(actor.activeCampusId), repo.listEntitlementsOfCategory(actor.activeCampusId, categoryId)]);
    const byType = new Map(stored.map((entry) => [Number(entry.leave_type_id), entitlementShape(entry)]));
    return {
      category: { id: Number(category.id), name: category.name, stage: category.stage },
      rows: types.map((type) => ({
        leaveTypeId: Number(type.id),
        code: type.code,
        name: type.name,
        isActive: isOn(type.is_active),
        updatedAt: type.updated_token,
        entitlement: byType.get(Number(type.id)) ?? null,
      })),
    };
  },

  // Replaces the rules of the submitted categories in one transaction: a row with every field empty (no days, no credit, no note, no cap, no service wait, no lapse, no ESI exclusion) is removed, any other is
  // stored. Categories that are not submitted (including inactive ones) are left alone. Stale-save protection: expectedUpdatedAt must equal
  // the leave type row's current token (read under FOR UPDATE), otherwise nothing is written. The audit row names the fields that changed
  // and the old and new numbers; a changed note is recorded as "note" only, never its text.
  async saveEntitlements(actor, id, input) {
    await requireCampusWide(actor, "HR.LEAVETYPE.EDIT");
    const data = saveEntitlementsSchema.parse(input);
    const categories = await employmentCategoryService.listActiveByStages(actor, STAGES);
    const allowed = new Set(categories.map((category) => Number(category.id)));
    if (data.rows.some((row) => !allowed.has(row.employmentCategoryId))) throw errors.validation("Choose only active employment categories of this campus.");

    return withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      if (row.updated_token !== data.expectedUpdatedAt) throw staleEntitlements();

      const stored = new Map((await repo.listEntitlements(id, conn)).map((entry) => [Number(entry.employment_category_id), entitlementShape(entry)]));
      const oldValues = {};
      const newValues = {};
      for (const next of data.rows) {
        const before = stored.get(next.employmentCategoryId) ?? null;
        const key = `category_${next.employmentCategoryId}`;
        if (isEmptyEntitlement(next)) {
          if (!before) continue;
          await repo.deleteEntitlement(id, next.employmentCategoryId, conn);
          oldValues[key] = Object.fromEntries(VALUE_FIELDS.map((field) => [field, before[field]]));
          newValues[key] = { removed: true };
          continue;
        }
        const base = before ?? { ...EMPTY_ENTITLEMENT };
        const changed = [...VALUE_FIELDS, "note"].filter((field) => base[field] !== next[field]);
        if (before && changed.length === 0) continue;
        await repo.upsertEntitlement(id, next, actor.id, conn);
        const fields = before ? changed : [...VALUE_FIELDS, "note"];
        oldValues[key] = before ? Object.fromEntries(fields.filter((f) => f !== "note").map((f) => [f, before[f]])) : { added: true };
        newValues[key] = Object.fromEntries(fields.filter((f) => f !== "note").map((f) => [f, next[f]]));
        if (fields.includes("note")) newValues[key].noteChanged = true;
      }

      const touched = Object.keys(newValues);
      if (touched.length === 0) return { updatedAt: row.updated_token, changed: 0 };
      const updatedAt = await repo.bumpToken(id, actor.id, conn);
      await audit(actor, conn, {
        entityType: "leave_entitlements",
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Leave type: ${row.code} entitlements changed (${touched.length} ${touched.length === 1 ? "category" : "categories"})`,
        oldValues,
        newValues,
      });
      return { updatedAt, changed: touched.length };
    });
  },
};
