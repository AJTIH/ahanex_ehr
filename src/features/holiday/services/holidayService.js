import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/holiday/repositories/holidayRepository";
import * as organizationRepository from "@/features/organization/repositories/organizationRepository";
import { assertCampusRangeOpen, assertRangeOpen } from "@/features/payroll/services/payrollLockGuard";
import { MAX_HOLIDAY_YEAR, MIN_HOLIDAY_YEAR, campusYear } from "@/features/holiday/constants/holiday-constants";
import { holidaySchema, saveHolidayOrganizationsSchema, updateHolidaySchema } from "@/features/holiday/validations/holiday-validation";

const notFound = () => new AppError("Holiday not found.", { code: "HOLIDAY_NOT_FOUND", status: 404 });
const inCampus = (actor, row) => Number(row.campus_id) === Number(actor.activeCampusId);
const isOn = (value) => Boolean(Number(value));
const snapshot = (row) => ({ holidayDate: row.holiday_date, name: row.name, holidayType: row.holiday_type, isActive: isOn(row.is_active) });
const label = (row) => `${row.holiday_date} ${row.name}`;
// Every institution (organization) of the campus, active or not (one deactivated later stays ticked). The organization repository is the only reader;
// the holiday rights decide, not the organization rights, because the campus-wide holiday right already covers the whole campus.
const ALL_ORGANIZATIONS = { sql: "1 = 1", params: [] };
const staleOrganizations = () => errors.conflict("The institutions were changed by someone else. Reload and try again.");

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "holidays", ...entry }, conn);
}

// Campus-wide data: the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const duplicate = () => errors.conflict("A holiday with this date and name already exists.");

// A holiday changes how its day reads in attendance, so pay (design 4.4, date of the data): the holiday's date(s) must be in an open payroll month of
// every organization it applies to. `organizationIds` empty = every organization of the campus. Called inside the write's transaction before its first write.
async function assertHolidayMonthsOpen(conn, actor, dates, organizationIds) {
  for (const date of [...new Set(dates)]) {
    if (organizationIds.length === 0) await assertCampusRangeOpen(conn, actor.activeCampusId, date);
    else for (const organizationId of organizationIds) await assertRangeOpen(conn, organizationId, date);
  }
}

export const holidayService = {
  // The list always covers ONE year (default: the campus's current year) and is a bounded page (rule 16): pageSize is clamped to 1..200.
  // An optional organizationId keeps the holidays that apply to that institution: those with no institution rows (all) and those with a row for it.
  // Every row carries institution_names (empty = all institutions), read for the whole page in one extra query.
  async list(actor, { year, organizationId, page = 1, pageSize = 200 } = {}) {
    await requireCampusWide(actor, "HR.HOLIDAY.VIEW");
    const wantedYear = Math.trunc(Number(year));
    const chosen = wantedYear >= MIN_HOLIDAY_YEAR && wantedYear <= MAX_HOLIDAY_YEAR ? wantedYear : campusYear();
    const wantedOrganization = Math.trunc(Number(organizationId));
    const organization = wantedOrganization > 0 ? wantedOrganization : null;
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 200, 1), 200);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const [rows, total] = await Promise.all([
      repo.listRows(actor.activeCampusId, { year: chosen, organizationId: organization, limit: size, offset: (current - 1) * size }),
      repo.countRows(actor.activeCampusId, { year: chosen, organizationId: organization }),
    ]);
    const names = new Map();
    for (const link of await repo.listInstitutionNames(rows.map((row) => Number(row.id)))) {
      const key = Number(link.holiday_id);
      names.set(key, [...(names.get(key) ?? []), link.name]);
    }
    const items = rows.map((row) => ({ ...row, institution_names: names.get(Number(row.id)) ?? [] }));
    return { items, total, year: chosen, organizationId: organization, page: current, pageSize: size };
  },

  // The institutions the list can be filtered by: the campus's organizations (active or not), name order.
  async listInstitutions(actor) {
    await requireCampusWide(actor, "HR.HOLIDAY.VIEW");
    const organizations = await organizationRepository.listOrganizations(ALL_ORGANIZATIONS, actor.activeCampusId);
    return organizations.map((o) => ({ id: Number(o.id), name: o.name })).sort((a, b) => a.name.localeCompare(b.name));
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.HOLIDAY.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    return row;
  },

  async create(actor, input) {
    await requireCampusWide(actor, "HR.HOLIDAY.ADD");
    const data = holidaySchema.parse(input);
    if (await repo.findDuplicate(actor.activeCampusId, data.holidayDate, data.name)) throw duplicate();
    try {
      return await withTransaction(async (conn) => {
        await assertHolidayMonthsOpen(conn, actor, [data.holidayDate], []);
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Holiday: ${data.holidayDate} ${data.name} created`, newValues: data });
        return { id, holidayDate: data.holidayDate, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },

  // The row is locked FOR UPDATE and the checks run in the same transaction.
  async update(actor, id, input) {
    await requireCampusWide(actor, "HR.HOLIDAY.EDIT");
    const data = updateHolidaySchema.parse(input);
    try {
      await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || !inCampus(actor, row)) throw notFound();
        if (await repo.findDuplicate(actor.activeCampusId, data.holidayDate, data.name, Number(id), conn)) throw duplicate();
        const before = snapshot(row);
        // A name-only edit does not change any day; a new date, type or active switch changes the old and the new day.
        if (before.holidayDate !== data.holidayDate || before.holidayType !== data.holidayType || before.isActive !== data.isActive) {
          await assertHolidayMonthsOpen(conn, actor, [row.holiday_date, data.holidayDate], (await repo.listOrganizationIds(Number(id), conn)) ?? []);
        }
        await repo.updateRow(id, { ...data, updatedBy: actor.id }, conn);
        const changed = Object.keys(before).filter((field) => before[field] !== data[field]);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: Number(id),
          summary: before.isActive && !data.isActive ? `Holiday: ${label(row)} deactivated` : `Holiday: ${label(row)} updated`,
          oldValues: Object.fromEntries(changed.map((field) => [field, before[field]])),
          newValues: Object.fromEntries(changed.map((field) => [field, data[field]])),
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },

  // Every institution of the campus with the ones this holiday is limited to (none = all institutions), and the stale-save token: the change
  // time of the holiday row, which a save moves forward.
  async getOrganizations(actor, id) {
    await requireCampusWide(actor, "HR.HOLIDAY.VIEW");
    const row = await repo.getRow(id);
    if (!row || !inCampus(actor, row)) throw notFound();
    const [organizations, selected] = await Promise.all([organizationRepository.listOrganizations(ALL_ORGANIZATIONS, actor.activeCampusId), repo.listOrganizationIds(id)]);
    return {
      holiday: { id: Number(row.id), holidayDate: row.holiday_date, name: row.name },
      updatedAt: row.updated_token,
      organizationIds: selected,
      organizations: organizations.map((o) => ({ id: Number(o.id), name: o.name, code: o.code, isActive: isOn(o.is_active) })),
    };
  },

  // Replaces the holiday's institutions in one transaction (the difference is deleted and inserted, so unchanged rows stay). No rows = all.
  // Only organizations of the actor's campus. Stale-save protection: expectedUpdatedAt must equal the holiday row's current token (read under
  // FOR UPDATE), otherwise nothing is written. The audit row holds the added and removed organization ids, nothing else.
  async saveOrganizations(actor, id, input) {
    await requireCampusWide(actor, "HR.HOLIDAY.EDIT");
    const data = saveHolidayOrganizationsSchema.parse(input);
    const campusOrganizations = await organizationRepository.listOrganizations(ALL_ORGANIZATIONS, actor.activeCampusId);
    const allowed = new Set(campusOrganizations.map((o) => Number(o.id)));
    if (data.organizationIds.some((organizationId) => !allowed.has(organizationId))) throw errors.validation("Choose only institutions of this campus.");

    return withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      if (row.updated_token !== data.expectedUpdatedAt) throw staleOrganizations();

      const current = await repo.listOrganizationIds(id, conn);
      const wanted = new Set(data.organizationIds);
      const have = new Set(current);
      const added = data.organizationIds.filter((organizationId) => !have.has(organizationId));
      const removed = current.filter((organizationId) => !wanted.has(organizationId));
      if (added.length === 0 && removed.length === 0) return { updatedAt: row.updated_token, changed: 0 };
      // From or to "all institutions" changes the day for every organization; otherwise only for the ones added or removed.
      await assertHolidayMonthsOpen(conn, actor, [row.holiday_date], current.length === 0 || wanted.size === 0 ? [] : [...added, ...removed]);

      await repo.deleteOrganizations(id, removed, conn);
      await repo.insertOrganizations(id, added, actor.id, conn);
      const updatedAt = await repo.bumpToken(id, actor.id, conn);
      await audit(actor, conn, {
        entityType: "holiday_organizations",
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Holiday: ${label(row)} institutions changed (${added.length} added, ${removed.length} removed)`,
        oldValues: { removedOrganizationIds: removed },
        newValues: { addedOrganizationIds: added },
      });
      return { updatedAt, changed: added.length + removed.length };
    });
  },

  // Deactivate, never delete: past attendance keeps its meaning.
  async setActive(actor, id, isActive) {
    await requireCampusWide(actor, "HR.HOLIDAY.EDIT");
    const wanted = Boolean(isActive);
    await withTransaction(async (conn) => {
      const row = await repo.getRowForUpdate(id, conn);
      if (!row || !inCampus(actor, row)) throw notFound();
      if (isOn(row.is_active) === wanted) return;
      await assertHolidayMonthsOpen(conn, actor, [row.holiday_date], (await repo.listOrganizationIds(Number(id), conn)) ?? []);
      await repo.setActive(id, wanted, actor.id, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Holiday: ${label(row)} ${wanted ? "reactivated" : "deactivated"}`,
        oldValues: { isActive: !wanted },
        newValues: { isActive: wanted },
      });
    });
  },
};
