import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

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
vi.mock("@/features/wage/repositories/wageRepository", () => ({
  getSubject: vi.fn(),
  lockTerm: vi.fn(),
  listLines: vi.fn(),
  getLine: vi.fn(),
  listLinesOfHead: vi.fn(),
  insertLine: vi.fn(),
  setEffectiveTo: vi.fn(),
  voidLine: vi.fn(),
  countLinesByEmployee: vi.fn(),
}));
vi.mock("@/features/employee/services/employeeService", () => ({ employeeService: { list: vi.fn() } }));
vi.mock("@/features/pay-head/services/payHeadService", () => ({ payHeadService: { listActive: vi.fn(), findActive: vi.fn() } }));
vi.mock("@/features/profile/services/statutoryService", () => ({ statutoryService: { get: vi.fn() } }));

const repo = await import("@/features/wage/repositories/wageRepository");
const { auditService } = await import("@/services/auditService");
const { payHeadService } = await import("@/features/pay-head/services/payHeadService");
const { wageService } = await import("@/features/wage/services/wageService");

const ORG = 3;
const DEPT = 30;
const subject = (patch = {}) => ({
  id: 41, campus_id: 1, employee_no: 7007, full_name: "Asha Nair", status: "ACTIVE", term_start: "2026-01-05", term_end: null, left_on: null,
  previous_employee_id: null, organization_id: ORG, department_id: DEPT, ...patch,
});
const line = (patch = {}) => ({
  id: 10, employeeId: 41, payHeadId: 5, headName: "Basic + DA", kind: "EARNING", isCodeWage: true, amount: "1500.10", effectiveFrom: "2026-02-01", effectiveTo: null, voidedAt: null, ...patch,
});

const PERMS = ["PAYROLL.VIEW", "PAYROLL.EDIT"];
const editor = makeActor({ permissions: PERMS, sensitiveAccess: true });
const scopedTo = (grant) => makeActor({ permissions: [], sensitiveAccess: true, scoped: { "PAYROLL.VIEW": grant, "PAYROLL.EDIT": grant } });

const add = (actor = editor, patch = {}) => wageService.addLine(actor, 41, { payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-03-01", ...patch });
const change = (actor = editor, patch = {}) => wageService.changeLine(actor, 10, { amount: "1700.00", effectiveFrom: "2026-03-01", ...patch });
const end = (actor = editor, patch = {}) => wageService.endLine(actor, 10, { effectiveTo: "2026-03-31", ...patch });
const voidIt = (actor = editor) => wageService.voidLine(actor, 10);
const copy = (actor = editor) => wageService.copyFromPreviousTerm(actor, 41);

const noWrites = () => {
  expect(repo.insertLine).not.toHaveBeenCalled();
  expect(repo.setEffectiveTo).not.toHaveBeenCalled();
  expect(repo.voidLine).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  repo.getSubject.mockResolvedValue(subject());
  repo.lockTerm.mockResolvedValue({ id: 41, status: "ACTIVE" });
  repo.getLine.mockResolvedValue(line());
  repo.listLines.mockResolvedValue([]);
  repo.listLinesOfHead.mockResolvedValue([]);
  repo.insertLine.mockResolvedValue(100);
  repo.setEffectiveTo.mockResolvedValue(undefined);
  repo.voidLine.mockResolvedValue(undefined);
  payHeadService.findActive.mockResolvedValue({ id: 5, name: "Basic + DA", kind: "EARNING", is_active: 1 });
});

describe("authorization of every write (PAYROLL.EDIT and PAYROLL.VIEW, each within scope, plus the user's switch)", () => {
  const writes = { addLine: () => add, changeLine: () => change, endLine: () => end, voidLine: () => voidIt, copyFromPreviousTerm: () => copy };

  it("refuses a caller with no session and touches nothing", async () => {
    for (const [name, pick] of Object.entries(writes)) {
      await expect(Promise.resolve().then(() => pick()(null)), name).rejects.toBeTruthy();
    }
    noWrites();
    expect(repo.lockTerm).not.toHaveBeenCalled();
  });

  it("refuses the right with the sensitive-data switch off, and audits the denial without a value", async () => {
    const noSwitch = makeActor({ permissions: PERMS, sensitiveAccess: false });
    for (const [name, pick] of Object.entries(writes)) await expect(pick()(noSwitch), name).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED" }));
    noWrites();
    expect(repo.lockTerm).not.toHaveBeenCalled();
  });

  it("refuses PAYROLL.EDIT without PAYROLL.VIEW, PAYROLL.VIEW without PAYROLL.EDIT, and a right held only at another campus", async () => {
    for (const actor of [
      makeActor({ permissions: ["PAYROLL.EDIT"], sensitiveAccess: true }),
      makeActor({ permissions: ["PAYROLL.VIEW"], sensitiveAccess: true }),
      makeActor({ permissions: [], elsewhere: PERMS, sensitiveAccess: true }),
    ]) {
      for (const [name, pick] of Object.entries(writes)) await expect(pick()(actor), name).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    noWrites();
  });

  it("refuses a user whose scope does not cover the employee's department, and allows one whose department or organization does", async () => {
    await expect(add(scopedTo({ departmentIds: [99] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityType: "employee_pay_lines", entityId: 41 }));
    noWrites();
    await expect(add(scopedTo({ departmentIds: [DEPT] }))).resolves.toMatchObject({ id: 100 });
    await expect(add(scopedTo({ organizationIds: [ORG] }))).resolves.toMatchObject({ id: 100 });
  });

  it("refuses an editor whose PAYROLL.EDIT scope is narrower than the employee even though PAYROLL.VIEW covers it", async () => {
    const mixed = makeActor({ permissions: [], sensitiveAccess: true, scoped: { "PAYROLL.VIEW": { organizationIds: [ORG] }, "PAYROLL.EDIT": { departmentIds: [99] } } });
    await expect(add(mixed)).rejects.toMatchObject({ code: "FORBIDDEN" });
    noWrites();
  });
});

describe("wageService.addLine", () => {
  it("locks the term, inserts the line and audits head, action and date in the same transaction, with no amount", async () => {
    await expect(add()).resolves.toEqual({ id: 100, employeeId: 41 });
    expect(repo.lockTerm).toHaveBeenCalledWith(41, TX);
    expect(repo.insertLine).toHaveBeenCalledWith({ employeeId: 41, payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-03-01", createdBy: editor.id }, TX);
    expect(repo.lockTerm.mock.invocationCallOrder[0]).toBeLessThan(repo.insertLine.mock.invocationCallOrder[0]);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "employee_pay_lines", entityId: 41, actorUserId: editor.id, newValues: { payHeadId: 5, action: "ADDED", effectiveFrom: "2026-03-01" } }),
      TX,
    );
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/1500/);
  });

  it("validates the input before reading anything", async () => {
    await expect(add(editor, { amount: "0" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(add(editor, { amount: "12.345" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(add(editor, { effectiveFrom: "2026-02-30" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getSubject).not.toHaveBeenCalled();
    noWrites();
  });

  it("is EMPLOYEE_NOT_FOUND (404) for a missing employee or one of another campus", async () => {
    repo.getSubject.mockResolvedValueOnce(null);
    await expect(add()).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    repo.getSubject.mockResolvedValueOnce(subject({ campus_id: 2 }));
    await expect(add()).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    noWrites();
  });

  it("refuses a term that is no longer current, without locking anything", async () => {
    repo.getSubject.mockResolvedValue(subject({ status: "LEFT", left_on: "2026-05-31" }));
    await expect(add()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/current term/) });
    expect(repo.lockTerm).not.toHaveBeenCalled();
    noWrites();
  });

  it("is a CONFLICT when the term was closed or deleted between the read and the lock", async () => {
    repo.lockTerm.mockResolvedValueOnce({ id: 41, status: "CLOSED" });
    await expect(add()).rejects.toMatchObject({ code: "CONFLICT" });
    repo.lockTerm.mockResolvedValueOnce(null);
    await expect(add()).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });

  it("turns a deadlock or lock timeout into the same CONFLICT", async () => {
    repo.insertLine.mockRejectedValueOnce(Object.assign(new Error("deadlock"), { code: "ER_LOCK_DEADLOCK" }));
    await expect(add()).rejects.toMatchObject({ code: "CONFLICT" });
    repo.insertLine.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "ER_LOCK_WAIT_TIMEOUT" }));
    await expect(add()).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses a head that is not active, and a start before the term started", async () => {
    payHeadService.findActive.mockResolvedValueOnce(null);
    await expect(add()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/pay head/) });
    await expect(add(editor, { effectiveFrom: "2026-01-04" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/2026-01-05/) });
    noWrites();
  });

  it("is a CONFLICT when the head already has an open line, even one that starts in the future", async () => {
    repo.listLinesOfHead.mockResolvedValueOnce([line()]);
    await expect(add()).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("2026-02-01") });
    repo.listLinesOfHead.mockResolvedValueOnce([line({ effectiveFrom: "2099-01-01" })]);
    await expect(add()).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });

  it("allows the head again from a day after an ended line, and refuses a start on or before its end", async () => {
    repo.listLinesOfHead.mockResolvedValue([line({ effectiveTo: "2026-03-31" })]);
    await expect(add(editor, { effectiveFrom: "2026-04-01" })).resolves.toMatchObject({ id: 100 });
    await expect(add(editor, { effectiveFrom: "2026-03-31" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("wageService.changeLine", () => {
  it("closes the open line the day before and starts the new one, in that order, keeping the head", async () => {
    await expect(change()).resolves.toEqual({ id: 100, employeeId: 41 });
    expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, "2026-02-28", TX); // the day before 1 March
    expect(repo.insertLine).toHaveBeenCalledWith({ employeeId: 41, payHeadId: 5, amount: "1700.00", effectiveFrom: "2026-03-01", replacesLineId: 10, createdBy: editor.id }, TX); // remembers the line it closed
    expect(repo.setEffectiveTo.mock.invocationCallOrder[0]).toBeLessThan(repo.insertLine.mock.invocationCallOrder[0]);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", newValues: { payHeadId: 5, action: "CHANGED", effectiveFrom: "2026-03-01" } }), TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/1500|1700/);
  });

  it("the day before 1 January is 31 December", async () => {
    repo.getLine.mockResolvedValue(line({ effectiveFrom: "2023-06-01" }));
    await change(editor, { effectiveFrom: "2024-01-01" });
    expect(repo.setEffectiveTo).toHaveBeenLastCalledWith(10, "2023-12-31", TX);
  });

  it("works on a line that has not started yet (a pending raise can be changed again)", async () => {
    repo.getLine.mockResolvedValue(line({ effectiveFrom: "2099-01-01" }));
    await change(editor, { effectiveFrom: "2099-02-01" });
    expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, "2099-01-31", TX);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ effectiveFrom: "2099-02-01" }), TX);
  });

  it("must take effect after the day the line started", async () => {
    for (const effectiveFrom of ["2026-02-01", "2026-01-31"]) {
      await expect(change(editor, { effectiveFrom })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/after 2026-02-01/) });
    }
    noWrites();
  });

  it("refuses a line that has ended (VALIDATION) and one voided meanwhile (CONFLICT)", async () => {
    repo.getLine.mockResolvedValue(line({ effectiveTo: "2026-02-28" }));
    await expect(change()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/ended/) });
    repo.getLine.mockResolvedValue(line({ voidedAt: "2026-02-02 10:00:00" }));
    await expect(change()).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });

  it("is PAY_LINE_NOT_FOUND (404) for a missing line, and refuses a line of a term that is no longer current", async () => {
    repo.getLine.mockResolvedValueOnce(null);
    await expect(change()).rejects.toMatchObject({ code: "PAY_LINE_NOT_FOUND", status: 404 });
    repo.getSubject.mockResolvedValue(subject({ status: "CLOSED", term_end: "2026-03-31" }));
    await expect(change()).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    noWrites();
  });
});

describe("wageService.endLine", () => {
  it("sets the end day and audits the head and the day, not an amount", async () => {
    await expect(end()).resolves.toEqual({ id: 10, employeeId: 41 });
    expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, "2026-03-31", TX);
    expect(repo.insertLine).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: { payHeadId: 5, action: "ENDED", effectiveTo: "2026-03-31" } }), TX);
  });

  it("can end on the very day it started, but not before", async () => {
    await expect(end(editor, { effectiveTo: "2026-02-01" })).resolves.toMatchObject({ id: 10 });
    await expect(end(editor, { effectiveTo: "2026-01-31" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/2026-02-01/) });
  });

  it("refuses a line that already ended", async () => {
    repo.getLine.mockResolvedValue(line({ effectiveTo: "2026-02-28" }));
    await expect(end()).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("wageService.voidLine", () => {
  const newer = line({ id: 11, effectiveFrom: "2026-03-01", effectiveTo: null, replacesLineId: 10 }); // made by a CHANGE of line 10
  const older = line({ id: 10, effectiveFrom: "2026-02-01", effectiveTo: "2026-02-28" });

  it("voids the latest line of a head and reopens the line it had closed the day before", async () => {
    repo.getLine.mockResolvedValue(newer);
    repo.listLinesOfHead.mockResolvedValue([newer, older]);
    await expect(wageService.voidLine(editor, 11)).resolves.toEqual({ id: 11, employeeId: 41 });
    expect(repo.voidLine).toHaveBeenCalledWith(11, editor.id, TX);
    expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, null, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: { payHeadId: 5, action: "VOIDED", effectiveFrom: "2026-03-01" } }), TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/1500/);
  });

  it("leaves the previous line closed when it ended with a gap before the voided one", async () => {
    repo.getLine.mockResolvedValue(newer);
    repo.listLinesOfHead.mockResolvedValue([newer, line({ id: 10, effectiveFrom: "2026-02-01", effectiveTo: "2026-02-10" })]);
    await wageService.voidLine(editor, 11);
    expect(repo.voidLine).toHaveBeenCalledWith(11, editor.id, TX);
    expect(repo.setEffectiveTo).not.toHaveBeenCalled();
  });

  it("does NOT reopen a line HR ended on purpose and then re-added from the next day (the voided line replaced nothing)", async () => {
    const readded = line({ id: 11, effectiveFrom: "2026-03-01", effectiveTo: null, replacesLineId: null }); // an ADD, not a change
    repo.getLine.mockResolvedValue(readded);
    repo.listLinesOfHead.mockResolvedValue([readded, older]); // older ended 2026-02-28, the day before: the same dates a change would leave
    await wageService.voidLine(editor, 11);
    expect(repo.voidLine).toHaveBeenCalledWith(11, editor.id, TX);
    expect(repo.setEffectiveTo).not.toHaveBeenCalled();
  });

  it("reopens only the line the voided one replaced, never another older line of the head", async () => {
    const oldest = line({ id: 9, effectiveFrom: "2026-01-01", effectiveTo: "2026-01-31" });
    repo.getLine.mockResolvedValue(newer);
    repo.listLinesOfHead.mockResolvedValue([newer, older, oldest]);
    await wageService.voidLine(editor, 11);
    expect(repo.setEffectiveTo).toHaveBeenCalledTimes(1);
    expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, null, TX);
  });

  it("voids the only line of a head without touching anything else", async () => {
    repo.getLine.mockResolvedValue(older);
    repo.listLinesOfHead.mockResolvedValue([older]);
    await wageService.voidLine(editor, 10);
    expect(repo.voidLine).toHaveBeenCalledTimes(1);
    expect(repo.setEffectiveTo).not.toHaveBeenCalled();
  });

  it("refuses to void a line that is not the latest of its head", async () => {
    repo.getLine.mockResolvedValue(older);
    repo.listLinesOfHead.mockResolvedValue([newer, older]);
    await expect(wageService.voidLine(editor, 10)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/latest/) });
    noWrites();
  });

  it("is a CONFLICT for a line voided meanwhile", async () => {
    repo.getLine.mockResolvedValue(line({ voidedAt: "2026-02-02 10:00:00" }));
    await expect(voidIt()).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });
});

describe("wageService.copyFromPreviousTerm", () => {
  const previous = subject({ id: 30, status: "CLOSED", term_start: "2025-01-05", term_end: "2026-01-04" });
  const previousLines = [
    line({ id: 1, employeeId: 30, payHeadId: 5, effectiveFrom: "2025-01-05", effectiveTo: null }), // open when the term closed: in force
    line({ id: 2, employeeId: 30, payHeadId: 6, effectiveFrom: "2025-01-05", effectiveTo: "2025-06-30" }), // ended earlier: not copied
    line({ id: 3, employeeId: 30, payHeadId: 7, effectiveFrom: "2025-01-05", effectiveTo: null }), // in force, but its head is inactive now
    line({ id: 4, employeeId: 30, payHeadId: 8, effectiveFrom: "2025-01-05", effectiveTo: null, voidedAt: "2025-02-01 09:00:00" }), // voided: not copied
  ];

  beforeEach(() => {
    repo.getSubject.mockImplementation(async (id) => (Number(id) === 30 ? previous : subject({ previous_employee_id: 30 })));
    repo.listLines.mockImplementation(async (id) => (Number(id) === 30 ? previousLines : []));
    payHeadService.findActive.mockImplementation(async (actor, id) => (Number(id) === 7 ? null : { id: Number(id), name: "Head", kind: "EARNING", is_active: 1 }));
  });

  it("copies the lines in force on the last day to the new term's start, skips an inactive head and reports both counts", async () => {
    await expect(copy()).resolves.toEqual({ copied: 1, skipped: 1, employeeId: 41 });
    expect(repo.insertLine).toHaveBeenCalledTimes(1);
    expect(repo.insertLine).toHaveBeenCalledWith({ employeeId: 41, payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-01-05", createdBy: editor.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ action: "COPIED", copied: 1, skipped: 1, fromEmployeeId: 30 }) }), TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/1500/);
  });

  it("refuses a term that already has pay lines, one with no previous term, and a previous term with nothing in force", async () => {
    repo.listLines.mockImplementation(async (id) => (Number(id) === 30 ? previousLines : [line({ employeeId: 41 })]));
    await expect(copy()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/already has/) });
    repo.getSubject.mockImplementation(async () => subject({ previous_employee_id: null }));
    await expect(copy()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/previous term/) });
    repo.getSubject.mockImplementation(async (id) => (Number(id) === 30 ? previous : subject({ previous_employee_id: 30 })));
    repo.listLines.mockImplementation(async (id) => (Number(id) === 30 ? [previousLines[1]] : []));
    await expect(copy()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/in force/) });
    expect(repo.insertLine).not.toHaveBeenCalled();
  });

  it("never copies two lines of one head: with no end day on record (an imported closed term) it takes only the newest open line", async () => {
    const noEnd = subject({ id: 30, status: "CLOSED", term_start: "2024-01-01", term_end: null, left_on: null });
    repo.getSubject.mockImplementation(async (id) => (Number(id) === 30 ? noEnd : subject({ previous_employee_id: 30 })));
    repo.listLines.mockImplementation(async (id) =>
      Number(id) === 30
        ? [
            line({ id: 1, employeeId: 30, payHeadId: 5, amount: "1000.00", effectiveFrom: "2024-01-01", effectiveTo: "2024-12-31" }), // ended: not in force
            line({ id: 2, employeeId: 30, payHeadId: 5, amount: "1200.00", effectiveFrom: "2025-01-01", effectiveTo: null }), // open
            line({ id: 3, employeeId: 30, payHeadId: 5, amount: "1300.00", effectiveFrom: "2025-06-01", effectiveTo: null }), // a second open line of the same head (bad legacy data)
          ]
        : [],
    );
    await expect(copy()).resolves.toEqual({ copied: 1, skipped: 0, employeeId: 41 });
    expect(repo.insertLine).toHaveBeenCalledTimes(1);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ payHeadId: 5, amount: "1300.00" }), TX);
  });

  it("with an end day it also keeps one line per head even if two overlap that day", async () => {
    repo.listLines.mockImplementation(async (id) =>
      Number(id) === 30
        ? [
            line({ id: 1, employeeId: 30, payHeadId: 5, amount: "1000.00", effectiveFrom: "2025-01-05", effectiveTo: null }),
            line({ id: 2, employeeId: 30, payHeadId: 5, amount: "1100.00", effectiveFrom: "2025-09-01", effectiveTo: null }),
          ]
        : [],
    );
    await expect(copy()).resolves.toMatchObject({ copied: 1 });
    expect(repo.insertLine).toHaveBeenCalledTimes(1);
    expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ amount: "1100.00" }), TX);
  });

  it("needs both keys for the previous term as well (its department is outside the actor's scope)", async () => {
    repo.getSubject.mockImplementation(async (id) => (Number(id) === 30 ? { ...previous, department_id: 99, organization_id: 8 } : subject({ previous_employee_id: 30 })));
    await expect(copy(scopedTo({ departmentIds: [DEPT] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertLine).not.toHaveBeenCalled();
  });
});
