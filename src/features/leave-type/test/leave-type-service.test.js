import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/employment-category/services/employmentCategoryService", () => ({ employmentCategoryService: { listActiveByStages: vi.fn() } }));
vi.mock("@/features/leave-type/repositories/leaveTypeRepository", () => ({
  listRows: vi.fn(),
  countRows: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  listActive: vi.fn(),
  findByCode: vi.fn(),
  findByName: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
  setActive: vi.fn(),
  bumpToken: vi.fn(),
  listEntitlements: vi.fn(),
  listActiveWithTokens: vi.fn(),
  listEntitlementsOfCategory: vi.fn(),
  upsertEntitlement: vi.fn(),
  deleteEntitlement: vi.fn(),
}));
vi.mock("@/features/leave-balance/repositories/leaveLedgerRepository", () => ({ hasEntriesForLeaveType: vi.fn() }));

const repo = await import("@/features/leave-type/repositories/leaveTypeRepository");
const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const { employmentCategoryService } = await import("@/features/employment-category/services/employmentCategoryService");
const { auditService } = await import("@/services/auditService");
const { leaveTypeService } = await import("@/features/leave-type/services/leaveTypeService");

const TOKEN = "2026-11-22T10:00:00.000Z";
const NEW_TOKEN = "2026-11-22T10:05:00.000Z";
const row = (patch = {}) => ({
  id: 7, campus_id: 1, code: "CL", name: "Casual", is_paid: 1, half_day_allowed: 1, counts_for_weekly_off: 1, gender_restriction: "ANY", doctors_only: 0, year_basis: "COMMON_DATE", is_active: 1, updated_token: TOKEN, ...patch,
});
const stored = (patch = {}) => ({ employment_category_id: 3, days_per_year: "12.0", credit_mode: "MONTHLY", min_service_months: 0, max_balance: null, lapses_at_year_end: 1, excludes_esi: 0, note: null, ...patch });
const entRow = (patch = {}) => ({ employmentCategoryId: 3, daysPerYear: 12, creditMode: "MONTHLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: true, excludesEsi: false, note: "", ...patch });
const input = { code: "cl2", name: "Casual two", isPaid: true, halfDayAllowed: false, countsForWeeklyOff: false, doctorsOnly: false, genderRestriction: "ANY" };
const editInput = { name: "Casual", isPaid: true, halfDayAllowed: true, countsForWeeklyOff: true, doctorsOnly: false, genderRestriction: "ANY", isActive: true };
const RIGHTS = ["HR.LEAVETYPE.ACCESS", "HR.LEAVETYPE.VIEW", "HR.LEAVETYPE.ADD", "HR.LEAVETYPE.EDIT"];
const manager = makeActor({ permissions: RIGHTS });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.countRows.mockResolvedValue(1);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.listActive.mockResolvedValue([row()]);
  repo.findByCode.mockResolvedValue(null);
  repo.findByName.mockResolvedValue(null);
  repo.insertRow.mockResolvedValue(8);
  repo.bumpToken.mockResolvedValue(NEW_TOKEN);
  repo.listEntitlements.mockResolvedValue([stored()]);
  repo.listActiveWithTokens.mockResolvedValue([row()]);
  repo.listEntitlementsOfCategory.mockResolvedValue([]);
  ledger.hasEntriesForLeaveType.mockResolvedValue(false);
  employmentCategoryService.listActiveByStages.mockResolvedValue([
    { id: 3, name: "Permanent", stage: "PERMANENT" },
    { id: 4, name: "Contract", stage: "CONTRACT" },
  ]);
});

authorizationCases({ name: "leaveTypeService.list", right: "HR.LEAVETYPE.VIEW", call: (a) => leaveTypeService.list(a), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "leaveTypeService.get (row 7)", right: "HR.LEAVETYPE.VIEW", call: (a) => leaveTypeService.get(a, 7), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "leaveTypeService.create", right: "HR.LEAVETYPE.ADD", call: (a) => leaveTypeService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({ name: "leaveTypeService.update (row 7)", right: "HR.LEAVETYPE.EDIT", call: (a) => leaveTypeService.update(a, 7, editInput), untouched: () => expect(repo.updateRow).not.toHaveBeenCalled() });
authorizationCases({ name: "leaveTypeService.setActive (row 7)", right: "HR.LEAVETYPE.EDIT", call: (a) => leaveTypeService.setActive(a, 7, false), untouched: () => expect(repo.setActive).not.toHaveBeenCalled() });
authorizationCases({ name: "leaveTypeService.getEntitlements (row 7)", right: "HR.LEAVETYPE.VIEW", call: (a) => leaveTypeService.getEntitlements(a, 7), untouched: () => expect(repo.listEntitlements).not.toHaveBeenCalled() });
authorizationCases({
  name: "leaveTypeService.getCategoryMatrix (category 3)",
  right: "HR.LEAVETYPE.VIEW",
  call: (a) => leaveTypeService.getCategoryMatrix(a, 3),
  untouched: () => {
    expect(repo.listActiveWithTokens).not.toHaveBeenCalled();
    expect(repo.listEntitlementsOfCategory).not.toHaveBeenCalled();
  },
});
authorizationCases({
  name: "leaveTypeService.saveEntitlements (row 7)",
  right: "HR.LEAVETYPE.EDIT",
  call: (a) => leaveTypeService.saveEntitlements(a, 7, { rows: [entRow({ daysPerYear: 10 })], expectedUpdatedAt: TOKEN }),
  untouched: () => expect(repo.upsertEntitlement).not.toHaveBeenCalled(),
});

describe("leaveTypeService.list", () => {
  it("returns a bounded page and clamps the page size", async () => {
    await expect(leaveTypeService.list(manager, { page: 2, pageSize: 9999, search: " cas " })).resolves.toEqual({ items: [row()], total: 1, page: 2, pageSize: 200 });
    expect(repo.listRows).toHaveBeenCalledWith(1, { search: "cas", limit: 200, offset: 200 });
  });
});

describe("leaveTypeService.create", () => {
  it("creates in one transaction with one audit event, the code upper-cased", async () => {
    await expect(leaveTypeService.create(manager, input)).resolves.toEqual({ id: 8, code: "CL2", name: "Casual two" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ code: "CL2", campusId: 1, createdBy: 10, genderRestriction: "ANY", doctorsOnly: false }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "leave_types", entityId: 8 }), TX);
  });

  it("passes the year basis to the insert (COMMON_DATE when not given) and audits it", async () => {
    await leaveTypeService.create(manager, input);
    expect(repo.insertRow).toHaveBeenLastCalledWith(expect.objectContaining({ yearBasis: "COMMON_DATE" }), TX);
    await leaveTypeService.create(manager, { ...input, yearBasis: "SERVICE_YEAR" });
    expect(repo.insertRow).toHaveBeenLastCalledWith(expect.objectContaining({ yearBasis: "SERVICE_YEAR" }), TX);
    expect(auditService.record).toHaveBeenLastCalledWith(expect.objectContaining({ eventType: "CREATE", newValues: expect.objectContaining({ yearBasis: "SERVICE_YEAR" }) }), TX);
  });

  it("refuses a duplicate code or name before writing, and turns a duplicate-key error into a conflict", async () => {
    repo.findByCode.mockResolvedValue({ id: 1 });
    await expect(leaveTypeService.create(manager, input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("code") });
    repo.findByCode.mockResolvedValue(null);
    repo.findByName.mockResolvedValue({ id: 1 });
    await expect(leaveTypeService.create(manager, input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("name") });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByName.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(leaveTypeService.create(manager, input)).rejects.toMatchObject({ status: 409 });
  });

  it("rejects an invalid gender restriction before touching anything", async () => {
    await expect(leaveTypeService.create(manager, { ...input, genderRestriction: "X" })).rejects.toBeTruthy();
    expect(repo.findByCode).not.toHaveBeenCalled();
  });
});

describe("leaveTypeService.update / setActive", () => {
  it("saves the attendance sheet codes and audits their old and new values", async () => {
    await leaveTypeService.update(manager, 7, { ...editInput, attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL" });
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ oldValues: expect.objectContaining({ attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null }), newValues: expect.objectContaining({ attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL" }) }),
      TX,
    );
  });

  it("saves the two day-limit flags and audits their old and new values", async () => {
    await leaveTypeService.update(manager, 7, { ...editInput, exemptFromDayLimits: true, requiresDirector: true });
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ exemptFromDayLimits: true, requiresDirector: true }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ oldValues: expect.objectContaining({ exemptFromDayLimits: false, requiresDirector: false }), newValues: expect.objectContaining({ exemptFromDayLimits: true, requiresDirector: true }) }),
      TX,
    );
  });

  it("locks the row, updates and audits old and new values", async () => {
    await leaveTypeService.update(manager, 7, { ...editInput, doctorsOnly: true });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ doctorsOnly: true, updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityId: 7, oldValues: expect.objectContaining({ doctorsOnly: false }), newValues: expect.objectContaining({ doctorsOnly: true }) }),
      TX,
    );
  });

  it("a changed year basis is saved and audited with the old and the new value", async () => {
    await leaveTypeService.update(manager, 7, { ...editInput, yearBasis: "SERVICE_YEAR" });
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ yearBasis: "SERVICE_YEAR", updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityId: 7, oldValues: expect.objectContaining({ yearBasis: "COMMON_DATE" }), newValues: expect.objectContaining({ yearBasis: "SERVICE_YEAR" }) }),
      TX,
    );
  });

  it("an update that leaves the year basis out does not pass one on and does not audit it", async () => {
    await leaveTypeService.update(manager, 7, editInput);
    expect(repo.updateRow.mock.calls[0][1].yearBasis).toBeUndefined();
    expect(auditService.record.mock.calls[0][0].newValues).not.toHaveProperty("yearBasis");
  });

  it("refuses to change the year basis once the leave type has ledger rows, writing nothing", async () => {
    ledger.hasEntriesForLeaveType.mockResolvedValue(true);
    const message = "The year basis cannot be changed after credits have been posted for this leave type.";
    await expect(leaveTypeService.update(manager, 7, { ...editInput, yearBasis: "SERVICE_YEAR" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message,
      fieldErrors: { yearBasis: [message] },
    });
    expect(ledger.hasEntriesForLeaveType).toHaveBeenCalledWith(7, TX); // checked inside the transaction, after the locked read
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("allows other changes of a leave type with ledger rows when the year basis is unchanged or left out", async () => {
    ledger.hasEntriesForLeaveType.mockResolvedValue(true);
    await leaveTypeService.update(manager, 7, { ...editInput, yearBasis: "COMMON_DATE", isPaid: false });
    await leaveTypeService.update(manager, 7, { ...editInput, isPaid: false });
    expect(repo.updateRow).toHaveBeenCalledTimes(2);
    expect(ledger.hasEntriesForLeaveType).not.toHaveBeenCalled(); // nothing to check when the year basis does not change
  });

  it("allows the year basis to change while the leave type has no ledger rows", async () => {
    await leaveTypeService.update(manager, 7, { ...editInput, yearBasis: "SERVICE_YEAR" });
    expect(ledger.hasEntriesForLeaveType).toHaveBeenCalledWith(7, TX);
    expect(repo.updateRow).toHaveBeenCalledWith(7, expect.objectContaining({ yearBasis: "SERVICE_YEAR" }), TX);
  });

  it("refuses a name another leave type has, and a row of another campus", async () => {
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(leaveTypeService.update(manager, 7, { ...editInput, name: "Sick" })).rejects.toMatchObject({ status: 409 });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(leaveTypeService.update(manager, 7, editInput)).rejects.toMatchObject({ code: "LEAVE_TYPE_NOT_FOUND" });
  });

  it("deactivation changes only the flag and keeps the entitlements", async () => {
    await leaveTypeService.setActive(manager, 7, false);
    expect(repo.setActive).toHaveBeenCalledWith(7, false, 10, TX);
    expect(repo.deleteEntitlement).not.toHaveBeenCalled();
    expect(repo.upsertEntitlement).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it("does nothing, and audits nothing, when the flag already has that value", async () => {
    await leaveTypeService.setActive(manager, 7, true);
    expect(repo.setActive).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("leaveTypeService.listActive", () => {
  it("returns the active types as plain values, needing no right", async () => {
    const nobody = makeActor({ permissions: [] });
    await expect(leaveTypeService.listActive(nobody)).resolves.toEqual([expect.objectContaining({ id: 7, code: "CL", genderRestriction: "ANY", doctorsOnly: false })]);
    expect(repo.listActive).toHaveBeenCalledWith(1);
  });
});

describe("leaveTypeService.getEntitlements", () => {
  it("returns one row per active category (empty default where no rule) and the token", async () => {
    const result = await leaveTypeService.getEntitlements(manager, 7);
    expect(result.updatedAt).toBe(TOKEN);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ employmentCategoryId: 3, categoryName: "Permanent", daysPerYear: 12, creditMode: "MONTHLY", lapsesAtYearEnd: true });
    expect(result.rows[1]).toMatchObject({ employmentCategoryId: 4, daysPerYear: 0, creditMode: "NONE", maxBalance: null, note: null });
  });
});

describe("leaveTypeService.getCategoryMatrix", () => {
  const types = [
    row({ id: 7, code: "CL", name: "Casual", updated_token: TOKEN }),
    row({ id: 8, code: "LOP", name: "Loss of pay", updated_token: "2026-11-22T11:00:00.000Z" }),
    row({ id: 9, code: "ML", name: "Maternity", updated_token: "2026-11-22T12:00:00.000Z" }),
  ];

  it("returns the category and one row per active leave type in the order the query gives (code order), with its own stale-save token", async () => {
    repo.listActiveWithTokens.mockResolvedValue(types);
    repo.listEntitlementsOfCategory.mockResolvedValue([{ leave_type_id: 7, ...stored() }]);
    const result = await leaveTypeService.getCategoryMatrix(manager, 3);
    expect(result.category).toEqual({ id: 3, name: "Permanent", stage: "PERMANENT" });
    expect(result.rows.map((r) => r.code)).toEqual(["CL", "LOP", "ML"]);
    expect(result.rows.map((r) => r.updatedAt)).toEqual([TOKEN, "2026-11-22T11:00:00.000Z", "2026-11-22T12:00:00.000Z"]);
    expect(result.rows[0]).toEqual({
      leaveTypeId: 7,
      code: "CL",
      name: "Casual",
      isActive: true,
      updatedAt: TOKEN,
      entitlement: { employmentCategoryId: 3, daysPerYear: 12, creditMode: "MONTHLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: true, excludesEsi: false, note: null },
    });
  });

  it("has entitlement null for a leave type the category has no rule for, and maps the stored shape for the others", async () => {
    repo.listActiveWithTokens.mockResolvedValue(types);
    repo.listEntitlementsOfCategory.mockResolvedValue([
      { leave_type_id: 9, ...stored({ days_per_year: "180.0", credit_mode: "PER_OCCASION", max_balance: "180.0", lapses_at_year_end: 0, excludes_esi: 1, note: "Twice" }) },
    ]);
    const { rows } = await leaveTypeService.getCategoryMatrix(manager, 3);
    expect(rows[0].entitlement).toBeNull();
    expect(rows[1].entitlement).toBeNull();
    expect(rows[2].entitlement).toEqual({ employmentCategoryId: 3, daysPerYear: 180, creditMode: "PER_OCCASION", minServiceMonths: 0, maxBalance: 180, lapsesAtYearEnd: false, excludesEsi: true, note: "Twice" });
  });

  it("reads with one query for the types and one for the category's entitlements, however many types there are", async () => {
    repo.listActiveWithTokens.mockResolvedValue(types);
    await leaveTypeService.getCategoryMatrix(manager, 4);
    expect(repo.listActiveWithTokens).toHaveBeenCalledTimes(1);
    expect(repo.listActiveWithTokens).toHaveBeenCalledWith(1);
    expect(repo.listEntitlementsOfCategory).toHaveBeenCalledTimes(1);
    expect(repo.listEntitlementsOfCategory).toHaveBeenCalledWith(1, 4);
    expect(repo.listEntitlements).not.toHaveBeenCalled();
    expect(repo.getRow).not.toHaveBeenCalled();
  });

  it("accepts the category id as a numeric string", async () => {
    await expect(leaveTypeService.getCategoryMatrix(manager, "4")).resolves.toMatchObject({ category: { id: 4, name: "Contract" } });
  });

  it("refuses a category that is not an active category of the campus (inactive, of another campus, unknown), reading nothing", async () => {
    // listActiveByStages only returns the active categories of the actor's campus.
    await expect(leaveTypeService.getCategoryMatrix(manager, 99)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(leaveTypeService.getCategoryMatrix(manager, "abc")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(employmentCategoryService.listActiveByStages).toHaveBeenCalledWith(manager, expect.any(Array));
    expect(repo.listActiveWithTokens).not.toHaveBeenCalled();
    expect(repo.listEntitlementsOfCategory).not.toHaveBeenCalled();
  });

  it("returns no rows when the campus has no active leave type", async () => {
    repo.listActiveWithTokens.mockResolvedValue([]);
    await expect(leaveTypeService.getCategoryMatrix(manager, 3)).resolves.toEqual({ category: { id: 3, name: "Permanent", stage: "PERMANENT" }, rows: [] });
  });
});

describe("leaveTypeService.saveEntitlements", () => {
  const save = (rows, token = TOKEN) => leaveTypeService.saveEntitlements(manager, 7, { rows, expectedUpdatedAt: token });

  it("stores a changed row in one transaction, moves the token and audits once with names and numbers", async () => {
    await expect(save([entRow({ daysPerYear: 10 })])).resolves.toEqual({ updatedAt: NEW_TOKEN, changed: 1 });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.upsertEntitlement).toHaveBeenCalledWith(7, expect.objectContaining({ employmentCategoryId: 3, daysPerYear: 10 }), 10, TX);
    expect(repo.bumpToken).toHaveBeenCalledWith(7, 10, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: "leave_entitlements", entityId: 7, oldValues: { category_3: { daysPerYear: 12 } }, newValues: { category_3: { daysPerYear: 10 } } }),
      TX,
    );
  });

  it("never puts the text of a note in the audit row", async () => {
    await save([entRow({ note: "Secret reasoning" })]);
    const entry = auditService.record.mock.calls[0][0];
    expect(JSON.stringify(entry)).not.toContain("Secret reasoning");
    expect(entry.newValues.category_3.noteChanged).toBe(true);
  });

  it("removes a row with 0 days, credit NONE and no note, and audits it", async () => {
    await save([entRow({ daysPerYear: 0, creditMode: "NONE", lapsesAtYearEnd: false })]);
    expect(repo.deleteEntitlement).toHaveBeenCalledWith(7, 3, TX);
    expect(repo.upsertEntitlement).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: { category_3: { removed: true } } }), TX);
  });

  it("keeps a row with 0 days and credit NONE when it still has a cap of 24", async () => {
    await save([entRow({ daysPerYear: 0, creditMode: "NONE", lapsesAtYearEnd: false, maxBalance: 24 })]);
    expect(repo.deleteEntitlement).not.toHaveBeenCalled();
    expect(repo.upsertEntitlement).toHaveBeenCalledWith(7, expect.objectContaining({ employmentCategoryId: 3, daysPerYear: 0, creditMode: "NONE", maxBalance: 24 }), 10, TX);
  });

  it("does not store an empty row that was never stored, and writes nothing when nothing changed", async () => {
    await expect(save([entRow(), entRow({ employmentCategoryId: 4, daysPerYear: 0, creditMode: "NONE", lapsesAtYearEnd: false })])).resolves.toEqual({ updatedAt: TOKEN, changed: 0 });
    expect(repo.upsertEntitlement).not.toHaveBeenCalled();
    expect(repo.deleteEntitlement).not.toHaveBeenCalled();
    expect(repo.bumpToken).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a stale expectedUpdatedAt and writes nothing", async () => {
    await expect(save([entRow({ daysPerYear: 10 })], "2026-11-22T09:00:00.000Z")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("changed by someone else") });
    expect(repo.upsertEntitlement).not.toHaveBeenCalled();
    expect(repo.bumpToken).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a category that is not an active category of the campus, before any write", async () => {
    await expect(save([entRow({ employmentCategoryId: 99 })])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.getRowForUpdate).not.toHaveBeenCalled();
    expect(repo.upsertEntitlement).not.toHaveBeenCalled();
  });

  it("refuses days of 366.5 and a credit mode outside the list", async () => {
    await expect(save([entRow({ daysPerYear: 366.5 })])).rejects.toBeTruthy();
    await expect(save([entRow({ creditMode: "WEEKLY" })])).rejects.toBeTruthy();
    expect(repo.getRowForUpdate).not.toHaveBeenCalled();
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(save([entRow({ daysPerYear: 10 })])).rejects.toMatchObject({ code: "LEAVE_TYPE_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(save([entRow({ daysPerYear: 10 })])).rejects.toMatchObject({ code: "LEAVE_TYPE_NOT_FOUND" });
  });
});
