import { beforeEach, describe, expect, it, vi } from "vitest";
import { errors } from "@/lib/errors";

vi.mock("@/lib/auth/authorization", () => ({ requireScope: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn() } }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listScopedDepartments: vi.fn() }));
vi.mock("@/features/employment-category/repositories/employmentCategoryRepository", () => ({ listRows: vi.fn() }));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({ loadRules: vi.fn(), listLeaveTypeNames: vi.fn(), listEmploymentsForRun: vi.fn() }));
vi.mock("@/features/leave-balance/repositories/leaveLedgerRepository", () => ({ listOpeningKeys: vi.fn() }));
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn(async () => ({ accrualStartDate: "2027-01-01" })) } }));
vi.mock("@/features/leave-balance/services/leaveLedgerService", () => ({ leaveLedgerService: { openingBalances: vi.fn() } }));

const { requireScope } = await import("@/lib/auth/authorization");
const { auditService } = await import("@/services/auditService");
const teamRepository = await import("@/features/attendance/repositories/teamAttendanceRepository");
const categoryRepository = await import("@/features/employment-category/repositories/employmentCategoryRepository");
const credit = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");
const { buildTemplate } = await import("@/features/leave-balance/lib/opening-sheet");
const { leaveOpeningBulkService } = await import("@/features/leave-balance/services/leaveOpeningBulkService");

const actor = { id: 9, activeCampusId: 1 };
const CL = 1;
const AL = 2;
const ML = 3; // per occasion: never a column
const departments = [
  { id: 1, name: "Nursing", parentId: null, organizationId: 1, organizationName: "Hospital" },
  { id: 2, name: "ICU", parentId: 1, organizationId: 1, organizationName: "Hospital" },
  { id: 3, name: "Pharmacy", parentId: null, organizationId: 1, organizationName: "Hospital" },
];
const people = [
  { employmentId: 10, personId: 100, empNo: 4516, fullName: "Anil K", organizationId: 1, categoryId: 7, departmentId: 1 },
  { employmentId: 11, personId: 101, empNo: 4517, fullName: "Meera P", organizationId: 1, categoryId: 7, departmentId: 2 },
  { employmentId: 12, personId: 102, empNo: 4518, fullName: "Ravi S", organizationId: 1, categoryId: 7, departmentId: 3 },
];

beforeEach(() => {
  vi.clearAllMocks();
  requireScope.mockResolvedValue({ all: true, organizationIds: [], departmentIds: [], self: false });
  teamRepository.listScopedDepartments.mockResolvedValue(departments);
  categoryRepository.listRows.mockResolvedValue([{ id: 7, name: "Permanent" }]);
  credit.loadRules.mockResolvedValue({
    rules: new Map([[7, new Map([[CL, { creditMode: "MONTHLY", maxBalance: null }], [AL, { creditMode: "ON_COMPLETION", maxBalance: 24 }], [ML, { creditMode: "PER_OCCASION", maxBalance: null }]])]]),
    leaveTypes: new Map([[CL, { isActive: true }], [AL, { isActive: true }], [ML, { isActive: true }]]),
  });
  credit.listLeaveTypeNames.mockResolvedValue(new Map([[CL, { code: "CL", name: "Casual" }], [AL, { code: "AL", name: "Annual" }], [ML, { code: "ML", name: "Maternity" }]]));
  credit.listEmploymentsForRun.mockImplementation(async (_campus, { filters }) => (filters.departmentIds ? people.filter((p) => filters.departmentIds.includes(p.departmentId)) : people));
  ledger.listOpeningKeys.mockResolvedValue(new Map());
  leaveLedgerService.openingBalances.mockImplementation(async (_actor, _id, { entries }) => ({ saved: entries.length, skipped: [] }));
});

describe("campus-wide Adjust is needed for everything", () => {
  it("refuses every method for a scoped holder", async () => {
    requireScope.mockResolvedValue({ all: false, organizationIds: [1], departmentIds: [], self: false });
    await expect(leaveOpeningBulkService.listSheet(actor, { departmentId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveOpeningBulkService.saveBulk(actor, { asOn: "2026-12-31", note: "Opening", rows: [] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveOpeningBulkService.templateFor(actor, { departmentId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveOpeningBulkService.previewImport(actor, Buffer.alloc(1))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveOpeningBulkService.confirmImport(actor, { asOn: "2026-12-31", note: "Opening", rows: [] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveOpeningBulkService.errorFile(actor, [])).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(leaveLedgerService.openingBalances).not.toHaveBeenCalled();
  });
});

describe("listSheet", () => {
  it("lists nothing until a department or organization is chosen", async () => {
    const sheet = await leaveOpeningBulkService.listSheet(actor, {});
    expect(sheet.rows).toEqual([]);
    expect(sheet.departments.map((d) => d.id)).toEqual([1, 2, 3]);
    expect(sheet.asOn).toBe("2026-12-31");
  });

  it("covers the department and its child departments by default, and only the department when children are switched off", async () => {
    const withChildren = await leaveOpeningBulkService.listSheet(actor, { departmentId: 1 });
    expect(withChildren.rows.map((r) => r.empNo)).toEqual([4516, 4517]);
    const only = await leaveOpeningBulkService.listSheet(actor, { departmentId: 1, includeChildren: false });
    expect(only.rows.map((r) => r.empNo)).toEqual([4516]);
  });

  it("makes a column only of the leave types a listed category may get a balance of (never a per-occasion type) and shows recorded balances", async () => {
    ledger.listOpeningKeys.mockResolvedValue(new Map([["10:1", "5.0"]]));
    const sheet = await leaveOpeningBulkService.listSheet(actor, { departmentId: 1 });
    expect(sheet.columns.map((c) => c.code)).toEqual(["CL", "AL"]);
    expect(sheet.rows[0].cells[CL]).toEqual({ allowed: true, existing: "5.0" });
    expect(sheet.rows[0].cells[AL]).toEqual({ allowed: true, existing: null });
    expect(sheet.rows[0]).toMatchObject({ categoryName: "Permanent", departmentName: "Nursing" });
  });

  it("answers not found for a department that does not exist", async () => {
    await expect(leaveOpeningBulkService.listSheet(actor, { departmentId: 99 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("saveBulk", () => {
  const save = (rows) => leaveOpeningBulkService.saveBulk(actor, { asOn: "2026-12-31", note: "Opening balance from old system", rows });

  it("writes once per employee with only the valid entries, counts recorded balances as skipped and audits a summary", async () => {
    ledger.listOpeningKeys.mockResolvedValue(new Map([["11:1", "3.0"]]));
    const result = await save([
      { employmentId: 10, entries: [{ leaveTypeId: CL, days: "5" }, { leaveTypeId: AL, days: "" }] },
      { employmentId: 11, entries: [{ leaveTypeId: CL, days: "4" }] },
    ]);
    expect(leaveLedgerService.openingBalances).toHaveBeenCalledTimes(1);
    expect(leaveLedgerService.openingBalances).toHaveBeenCalledWith(actor, 10, { asOn: "2026-12-31", note: "Opening balance from old system", entries: [{ leaveTypeId: CL, days: "5.0" }] });
    expect(result).toMatchObject({ saved: 1, skipped: 1, failed: 0 });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "LEAVE_BALANCE_ADJUSTED", newValues: expect.objectContaining({ source: "SCREEN", saved: 1, skipped: 1 }) }));
  });

  it("reports a leave type the category does not allow and an unknown employee without writing them", async () => {
    const result = await save([{ employmentId: 10, entries: [{ leaveTypeId: ML, days: "2" }] }, { employmentId: 999, entries: [{ leaveTypeId: CL, days: "1" }] }]);
    expect(leaveLedgerService.openingBalances).not.toHaveBeenCalled();
    expect(result.saved).toBe(0);
    expect(result.failures.map((f) => f.message)).toEqual(["Employee not found.", expect.stringMatching(/not allowed/)]);
  });

  it("keeps going when one employee fails", async () => {
    leaveLedgerService.openingBalances.mockImplementation(async (_actor, id, { entries }) => {
      if (id === 10) throw errors.validation("No leave year contains this date.");
      return { saved: entries.length, skipped: [] };
    });
    const result = await save([{ employmentId: 10, entries: [{ leaveTypeId: CL, days: "5" }] }, { employmentId: 11, entries: [{ leaveTypeId: CL, days: "4" }] }]);
    expect(result).toMatchObject({ saved: 1, failed: 1, failures: [{ empNo: 4516, employmentId: 10, message: "No leave year contains this date." }] });
  });

  it("defers (does not fail) an employee whose payroll month is locked, writes nothing for them and goes on with the rest (Task 5)", async () => {
    const { assertRangeOpen } = await import("@/features/payroll/services/payrollLockGuard");
    const { lockConn, LOCKED_TEXT } = await import("../../payroll/test/lock-conn.js");
    const lockError = await assertRangeOpen(lockConn({ locked: true }), 1, "2026-03-01").catch((error) => error); // the guard's own refusal
    leaveLedgerService.openingBalances.mockImplementation(async (_actor, id, { entries }) => {
      if (id === 10) throw lockError;
      return { saved: entries.length, skipped: [] };
    });
    const result = await save([{ employmentId: 10, entries: [{ leaveTypeId: CL, days: "5" }] }, { employmentId: 11, entries: [{ leaveTypeId: CL, days: "4" }] }]);
    expect(result).toMatchObject({ saved: 1, failed: 0, failures: [], deferred: 1, deferrals: [{ empNo: 4516, employmentId: 10, message: LOCKED_TEXT }] });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ saved: 1, deferred: 1 }) }));
  });

  it("shows the generic text, not the message, of an error that is not the application's own", async () => {
    leaveLedgerService.openingBalances.mockRejectedValue(new Error("ER_LOCK_WAIT_TIMEOUT: select ... from leave_balance_entries"));
    const result = await save([{ employmentId: 10, entries: [{ leaveTypeId: CL, days: "5" }] }]);
    expect(result.failures).toEqual([{ empNo: 4516, employmentId: 10, message: "This employee could not be saved." }]);
  });

  it("refuses a date on or after the accrual start before anything is written", async () => {
    await expect(leaveOpeningBulkService.saveBulk(actor, { asOn: "2027-01-01", note: "Opening", rows: [{ employmentId: 10, entries: [{ leaveTypeId: CL, days: "5" }] }] })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(leaveLedgerService.openingBalances).not.toHaveBeenCalled();
  });
});

describe("import", () => {
  it("previews a template the user filled in without writing anything", async () => {
    const buffer = await buildTemplate({ asOn: "2026-12-31", columns: [{ code: "CL", name: "Casual" }, { code: "AL", name: "Annual" }], rows: [{ empNo: 4516, fullName: "Anil K", category: "Permanent", department: "Nursing", existing: {} }] });
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet("Opening balances");
    ws.getRow(4).getCell(5).value = 5;
    ws.getRow(5).getCell(1).value = 9999;
    ws.getRow(5).getCell(5).value = 2;
    const filled = Buffer.from(await wb.xlsx.writeBuffer());

    const preview = await leaveOpeningBulkService.previewImport(actor, filled);
    expect(preview.counts).toEqual({ valid: 1, skipped: 0, problems: 1, employees: 1 });
    expect(preview.valid[0]).toMatchObject({ empNo: 4516, employmentId: 10, leaveTypeCode: "CL", days: "5.0" });
    expect(preview.problems[0]).toMatchObject({ rowNo: 5, message: "Emp No 9999 was not found." });
    expect(leaveLedgerService.openingBalances).not.toHaveBeenCalled();
  });

  it("confirm checks every row again: a type the category does not allow, an unknown employee and a late date save nothing", async () => {
    const result = await leaveOpeningBulkService.confirmImport(actor, { asOn: "2026-12-31", note: "Opening", rows: [{ employmentId: 10, leaveTypeId: ML, days: "2" }, { employmentId: 999, leaveTypeId: CL, days: "1" }] });
    expect(result.saved).toBe(0);
    expect(result.failed).toBe(2);
    expect(leaveLedgerService.openingBalances).not.toHaveBeenCalled();
    await expect(leaveOpeningBulkService.confirmImport(actor, { asOn: "2027-01-01", note: "Opening", rows: [{ employmentId: 10, leaveTypeId: CL, days: "1" }] })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("confirm saves the valid rows and audits the source as EXCEL", async () => {
    const result = await leaveOpeningBulkService.confirmImport(actor, { asOn: "2026-12-31", note: "Opening", rows: [{ employmentId: 10, leaveTypeId: CL, days: "5" }, { employmentId: 10, leaveTypeId: AL, days: "9" }] });
    expect(leaveLedgerService.openingBalances).toHaveBeenCalledWith(actor, 10, { asOn: "2026-12-31", note: "Opening", entries: [{ leaveTypeId: CL, days: "5.0" }, { leaveTypeId: AL, days: "9.0" }] });
    expect(result).toMatchObject({ saved: 2, failed: 0 });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ source: "EXCEL" }) }));
  });
});

describe("templateFor", () => {
  it("needs a department or organization and returns a file named after it", async () => {
    await expect(leaveOpeningBulkService.templateFor(actor, {})).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const { fileName, buffer } = await leaveOpeningBulkService.templateFor(actor, { departmentId: 1 });
    expect(fileName).toBe("opening-balances-Nursing-2026-12-31.xlsx");
    expect(buffer.length).toBeGreaterThan(1000);
  });
});
