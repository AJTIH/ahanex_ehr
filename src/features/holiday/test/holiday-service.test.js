import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/holiday/repositories/holidayRepository", () => ({
  listRows: vi.fn(),
  countRows: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  findDuplicate: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
  setActive: vi.fn(),
  bumpToken: vi.fn(),
  listOrganizationIds: vi.fn(),
  insertOrganizations: vi.fn(),
  deleteOrganizations: vi.fn(),
  listInstitutionNames: vi.fn(),
}));
vi.mock("@/features/organization/repositories/organizationRepository", () => ({ listOrganizations: vi.fn() }));

const repo = await import("@/features/holiday/repositories/holidayRepository");
const organizationRepository = await import("@/features/organization/repositories/organizationRepository");
const { auditService } = await import("@/services/auditService");
const { holidayService } = await import("@/features/holiday/services/holidayService");

const TOKEN = "2026-11-22T10:00:00.000Z";
const NEW_TOKEN = "2026-11-22T10:05:00.000Z";
const row = (patch = {}) => ({ id: 7, campus_id: 1, holiday_date: "2026-01-26", name: "Republic Day", holiday_type: "NATIONAL", is_active: 1, updated_token: TOKEN, ...patch });
const org = (id, patch = {}) => ({ id, campus_id: 1, code: `O${id}`, name: `Org ${id}`, is_active: 1, ...patch });
const input = { holidayDate: "2026-08-26", name: "Onam", holidayType: "FESTIVAL" };
const editInput = { holidayDate: "2026-01-26", name: "Republic Day", holidayType: "NATIONAL", isActive: true };
const RIGHTS = ["HR.HOLIDAY.ACCESS", "HR.HOLIDAY.VIEW", "HR.HOLIDAY.ADD", "HR.HOLIDAY.EDIT"];
const manager = makeActor({ permissions: RIGHTS });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.countRows.mockResolvedValue(1);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.findDuplicate.mockResolvedValue(null);
  repo.insertRow.mockResolvedValue(8);
  repo.bumpToken.mockResolvedValue(NEW_TOKEN);
  repo.listOrganizationIds.mockResolvedValue([1, 2]);
  repo.listInstitutionNames.mockResolvedValue([]);
  organizationRepository.listOrganizations.mockResolvedValue([org(1), org(2), org(3), org(4, { is_active: 0 })]);
});
afterEach(() => vi.useRealTimers());

authorizationCases({ name: "holidayService.list", right: "HR.HOLIDAY.VIEW", call: (a) => holidayService.list(a, { year: 2026 }), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "holidayService.get (row 7)", right: "HR.HOLIDAY.VIEW", call: (a) => holidayService.get(a, 7), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "holidayService.create", right: "HR.HOLIDAY.ADD", call: (a) => holidayService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({ name: "holidayService.update (row 7)", right: "HR.HOLIDAY.EDIT", call: (a) => holidayService.update(a, 7, editInput), untouched: () => expect(repo.updateRow).not.toHaveBeenCalled() });
authorizationCases({ name: "holidayService.setActive (row 7)", right: "HR.HOLIDAY.EDIT", call: (a) => holidayService.setActive(a, 7, false), untouched: () => expect(repo.setActive).not.toHaveBeenCalled() });
authorizationCases({ name: "holidayService.listInstitutions", right: "HR.HOLIDAY.VIEW", call: (a) => holidayService.listInstitutions(a), untouched: () => expect(organizationRepository.listOrganizations).not.toHaveBeenCalled() });
authorizationCases({ name: "holidayService.getOrganizations (row 7)", right: "HR.HOLIDAY.VIEW", call: (a) => holidayService.getOrganizations(a, 7), untouched: () => expect(repo.listOrganizationIds).not.toHaveBeenCalled() });
authorizationCases({
  name: "holidayService.saveOrganizations (row 7)",
  right: "HR.HOLIDAY.EDIT",
  call: (a) => holidayService.saveOrganizations(a, 7, { organizationIds: [1, 3], expectedUpdatedAt: TOKEN }),
  untouched: () => expect(repo.insertOrganizations).not.toHaveBeenCalled(),
});

describe("holidayService.list", () => {
  it("asks the repository for the chosen year only, bounded to a page", async () => {
    await expect(holidayService.list(manager, { year: "2027", page: 2, pageSize: 9999 })).resolves.toEqual({
      items: [{ ...row(), institution_names: [] }],
      total: 1,
      year: 2027,
      organizationId: null,
      page: 2,
      pageSize: 200,
    });
    expect(repo.listRows).toHaveBeenCalledWith(1, { year: 2027, organizationId: null, limit: 200, offset: 200 });
    expect(repo.countRows).toHaveBeenCalledWith(1, { year: 2027, organizationId: null });
  });

  it("passes a valid institution filter to the rows and the count, and treats anything else as all institutions", async () => {
    await holidayService.list(manager, { year: 2026, organizationId: "3" });
    expect(repo.listRows).toHaveBeenCalledWith(1, expect.objectContaining({ organizationId: 3 }));
    expect(repo.countRows).toHaveBeenCalledWith(1, { year: 2026, organizationId: 3 });
    for (const organizationId of [undefined, "", "abc", 0, -2]) {
      vi.clearAllMocks();
      repo.listRows.mockResolvedValue([row()]);
      repo.countRows.mockResolvedValue(1);
      repo.listInstitutionNames.mockResolvedValue([]);
      await expect(holidayService.list(manager, { year: 2026, organizationId })).resolves.toMatchObject({ organizationId: null });
      expect(repo.countRows).toHaveBeenCalledWith(1, { year: 2026, organizationId: null });
    }
  });

  it("attaches the institution names of the page's holidays from one grouped query (no names = every institution)", async () => {
    repo.listRows.mockResolvedValue([row({ id: 7 }), row({ id: 8, name: "Onam" }), row({ id: 9, name: "Vishu" })]);
    repo.listInstitutionNames.mockResolvedValue([
      { holiday_id: 7, organization_id: 2, name: "Diagnostics" },
      { holiday_id: 7, organization_id: 1, name: "Hospital" },
      { holiday_id: 9, organization_id: 1, name: "Hospital" },
    ]);
    const { items } = await holidayService.list(manager, { year: 2026 });
    expect(repo.listInstitutionNames).toHaveBeenCalledTimes(1);
    expect(repo.listInstitutionNames).toHaveBeenCalledWith([7, 8, 9]);
    expect(items.map((item) => item.institution_names)).toEqual([["Diagnostics", "Hospital"], [], ["Hospital"]]);
  });

  it("lists the campus's institutions for the filter in name order", async () => {
    organizationRepository.listOrganizations.mockResolvedValue([org(2, { name: "Pharmacy" }), org(1, { name: "Hospital" })]);
    await expect(holidayService.listInstitutions(manager)).resolves.toEqual([{ id: 1, name: "Hospital" }, { id: 2, name: "Pharmacy" }]);
    expect(organizationRepository.listOrganizations).toHaveBeenCalledWith({ sql: "1 = 1", params: [] }, 1);
  });

  it("defaults to the campus's current year in Asia/Kolkata, not the server's UTC year", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T20:00:00Z")); // 1 January 2027, 01:30 in India
    const result = await holidayService.list(manager);
    expect(result.year).toBe(2027);
    expect(repo.listRows).toHaveBeenCalledWith(1, expect.objectContaining({ year: 2027 }));
  });

  it("falls back to the campus year for a year that is missing or outside 2000..2100", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
    for (const year of [undefined, "", "abc", 1999, 2101]) await expect(holidayService.list(manager, { year })).resolves.toMatchObject({ year: 2026 });
  });
});

describe("holidayService.get", () => {
  it("treats a row of another campus or a missing row as not found", async () => {
    repo.getRow.mockResolvedValue(row({ campus_id: 2 }));
    await expect(holidayService.get(manager, 7)).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND", status: 404 });
    repo.getRow.mockResolvedValue(null);
    await expect(holidayService.get(manager, 7)).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
  });
});

describe("holidayService.create", () => {
  it("creates in one transaction with one audit event", async () => {
    await expect(holidayService.create(manager, input)).resolves.toEqual({ id: 8, holidayDate: "2026-08-26", name: "Onam" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ holidayDate: "2026-08-26", name: "Onam", holidayType: "FESTIVAL", campusId: 1, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "holidays", entityId: 8, campusId: 1, actorUserId: 10 }), TX);
  });

  it("refuses a duplicate date and name with a plain message before writing, and maps a duplicate-key error the same way", async () => {
    repo.findDuplicate.mockResolvedValue({ id: 1 });
    await expect(holidayService.create(manager, input)).rejects.toMatchObject({ status: 409, message: "A holiday with this date and name already exists." });
    expect(repo.findDuplicate).toHaveBeenCalledWith(1, "2026-08-26", "Onam");
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findDuplicate.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(holidayService.create(manager, input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("already exists") });
  });

  it("rejects an impossible date, before reading or writing anything", async () => {
    await expect(holidayService.create(manager, { ...input, holidayDate: "2026-02-30" })).rejects.toBeTruthy();
    expect(repo.findDuplicate).not.toHaveBeenCalled();
    expect(repo.insertRow).not.toHaveBeenCalled();
  });
});

describe("holidayService.getOrganizations", () => {
  it("returns every institution of the campus (inactive too), the limited ones and the token", async () => {
    const result = await holidayService.getOrganizations(manager, 7);
    expect(result.updatedAt).toBe(TOKEN);
    expect(result.organizationIds).toEqual([1, 2]);
    expect(result.organizations).toHaveLength(4);
    expect(result.organizations[3]).toMatchObject({ id: 4, isActive: false });
    expect(result.holiday).toEqual({ id: 7, holidayDate: "2026-01-26", name: "Republic Day" });
    expect(organizationRepository.listOrganizations).toHaveBeenCalledWith({ sql: "1 = 1", params: [] }, 1);
  });

  it("treats a row of another campus or a missing row as not found", async () => {
    repo.getRow.mockResolvedValue(row({ campus_id: 2 }));
    await expect(holidayService.getOrganizations(manager, 7)).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
    repo.getRow.mockResolvedValue(null);
    await expect(holidayService.getOrganizations(manager, 7)).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
  });
});

describe("holidayService.saveOrganizations", () => {
  const save = (organizationIds, token = TOKEN) => holidayService.saveOrganizations(manager, 7, { organizationIds, expectedUpdatedAt: token });

  it("replaces the set in one transaction: deletes the removed, inserts the added, moves the token and audits ids only", async () => {
    await expect(save([2, 3])).resolves.toEqual({ updatedAt: NEW_TOKEN, changed: 2 });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.deleteOrganizations).toHaveBeenCalledWith(7, [1], TX);
    expect(repo.insertOrganizations).toHaveBeenCalledWith(7, [3], 10, TX);
    expect(repo.bumpToken).toHaveBeenCalledWith(7, 10, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const entry = auditService.record.mock.calls[0][0];
    expect(entry).toMatchObject({ entityType: "holiday_organizations", eventType: "UPDATE", entityId: 7, oldValues: { removedOrganizationIds: [1] }, newValues: { addedOrganizationIds: [3] } });
    expect(JSON.stringify([entry.oldValues, entry.newValues])).not.toMatch(/Org \d|Republic/);
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
  });

  it("writes nothing and keeps the token when the set is unchanged", async () => {
    await expect(save([2, 1])).resolves.toEqual({ updatedAt: TOKEN, changed: 0 });
    expect(repo.deleteOrganizations).not.toHaveBeenCalled();
    expect(repo.insertOrganizations).not.toHaveBeenCalled();
    expect(repo.bumpToken).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("can clear the whole set (every institution again), and can tick a deactivated institution", async () => {
    await save([]);
    expect(repo.deleteOrganizations).toHaveBeenCalledWith(7, [1, 2], TX);
    vi.clearAllMocks();
    repo.getRowForUpdate.mockResolvedValue(row());
    repo.listOrganizationIds.mockResolvedValue([]);
    repo.bumpToken.mockResolvedValue(NEW_TOKEN);
    organizationRepository.listOrganizations.mockResolvedValue([org(4, { is_active: 0 })]);
    await save([4]);
    expect(repo.insertOrganizations).toHaveBeenCalledWith(7, [4], 10, TX);
  });

  it("refuses a stale expectedUpdatedAt and writes nothing", async () => {
    await expect(save([3], "2026-11-22T09:00:00.000Z")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("changed by someone else") });
    expect(repo.deleteOrganizations).not.toHaveBeenCalled();
    expect(repo.insertOrganizations).not.toHaveBeenCalled();
    expect(repo.bumpToken).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses an institution that is not of the campus, before the row is locked or anything written", async () => {
    await expect(save([3, 99])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.getRowForUpdate).not.toHaveBeenCalled();
    expect(repo.insertOrganizations).not.toHaveBeenCalled();
  });

  it("refuses more than 50 institutions, a repeated institution and a missing token before reading anything", async () => {
    await expect(save(Array.from({ length: 51 }, (_, i) => i + 1))).rejects.toBeTruthy();
    await expect(save([1, 1])).rejects.toBeTruthy();
    await expect(save([1], "")).rejects.toBeTruthy();
    expect(organizationRepository.listOrganizations).not.toHaveBeenCalled();
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(save([3])).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(save([3])).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
    expect(repo.insertOrganizations).not.toHaveBeenCalled();
  });
});

describe("holidayService.update / setActive", () => {
  it("locks the row, updates and audits only the changed fields", async () => {
    await holidayService.update(manager, 7, { ...editInput, holidayDate: "2026-01-27" });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.findDuplicate).toHaveBeenCalledWith(1, "2026-01-27", "Republic Day", 7, TX);
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ holidayDate: "2026-01-27", updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityType: "holidays", entityId: 7, oldValues: { holidayDate: "2026-01-26" }, newValues: { holidayDate: "2026-01-27" } }),
      TX,
    );
  });

  it("refuses a change that makes it the same as another holiday, writing nothing", async () => {
    repo.findDuplicate.mockResolvedValue({ id: 3 });
    await expect(holidayService.update(manager, 7, { ...editInput, name: "Onam" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("already exists") });
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("treats a row of another campus or a missing row as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(holidayService.update(manager, 7, editInput)).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(holidayService.setActive(manager, 7, false)).rejects.toMatchObject({ code: "HOLIDAY_NOT_FOUND" });
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(repo.setActive).not.toHaveBeenCalled();
  });

  it("deactivation changes only the flag and records one audit event", async () => {
    await holidayService.setActive(manager, 7, false);
    expect(repo.setActive).toHaveBeenCalledWith(7, false, 10, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ oldValues: { isActive: true }, newValues: { isActive: false } }), TX);
  });

  it("does nothing, and audits nothing, when the flag already has that value", async () => {
    await holidayService.setActive(manager, 7, true);
    expect(repo.setActive).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
});
