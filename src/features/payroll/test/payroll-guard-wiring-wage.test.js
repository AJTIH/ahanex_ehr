import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { LOCKED_TEXT, lockConn, periodReads } from "./lock-conn.js";

// Task 5, wages: every pay-line write checks the payroll months it changes, in the employee's organization on those days.
// An open-ended line pays every month from its start, so add / change / copy check from the line's start to today, end checks from the day after
// the end to today, and void checks the days the voided line covered. (A line that started earlier and is still open is not itself blocked: only the
// dates a write puts on record are checked.) The real guard runs against a fake connection (lock-conn.js).

let conn = lockConn();
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn() } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(async (fn) => fn(conn)) }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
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

const editor = makeActor({ permissions: ["PAYROLL.VIEW", "PAYROLL.EDIT"], sensitiveAccess: true });
const subject = (patch = {}) => ({
  id: 41, campus_id: 1, employee_no: 7007, full_name: "Asha Nair", status: "ACTIVE", term_start: "2026-01-05", term_end: null, left_on: null,
  previous_employee_id: null, organization_id: 3, department_id: 30, ...patch,
});
const line = (patch = {}) => ({ id: 10, employeeId: 41, payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-02-01", effectiveTo: null, voidedAt: null, replacesLineId: null, ...patch });
const writes = () => [repo.insertLine, repo.setEffectiveTo, repo.voidLine, auditService.record];

// Locked run: ONLY March 2026 is locked, so a refusal proves the write's range really reaches March. Then the open run.
async function expectGuarded(call, wrote) {
  conn = lockConn({ lockedMonths: ["2026-03"] });
  await expect(call()).rejects.toThrow(LOCKED_TEXT);
  for (const write of writes()) expect(write).not.toHaveBeenCalled();
  vi.clearAllMocks();
  conn = lockConn({ locked: false });
  await call();
  wrote();
}

// The months the guard read for the employee on the last call: [fromMonth, toMonth] of the range read.
const checkedMonths = () => periodReads(conn).map(([, params]) => params.slice(1));

beforeEach(() => {
  vi.clearAllMocks();
  conn = lockConn();
  repo.getSubject.mockResolvedValue(subject());
  repo.lockTerm.mockResolvedValue({ id: 41, status: "ACTIVE" });
  repo.getLine.mockResolvedValue(line());
  repo.listLines.mockResolvedValue([]);
  repo.listLinesOfHead.mockResolvedValue([]);
  repo.insertLine.mockResolvedValue(100);
  payHeadService.findActive.mockResolvedValue({ id: 5, name: "Basic + DA", kind: "EARNING", is_active: 1 });
});

describe("wage pay lines", () => {
  it("addLine: from the line's start (a March start is refused while March is locked)", async () => {
    await expectGuarded(() => wageService.addLine(editor, 41, { payHeadId: 5, amount: "1500.10", effectiveFrom: "2026-03-01" }), () => expect(repo.insertLine).toHaveBeenCalledTimes(1));
    expect(checkedMonths()[0][0]).toBe("2026-03");
  });

  it("changeLine: from the new start", async () => {
    await expectGuarded(() => wageService.changeLine(editor, 10, { amount: "1700.00", effectiveFrom: "2026-03-01" }), () => {
      expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, "2026-02-28", expect.anything());
      expect(repo.insertLine).toHaveBeenCalledTimes(1);
    });
    expect(checkedMonths()[0][0]).toBe("2026-03");
  });

  it("endLine: from the day after the end (ending on 15 March changes March)", async () => {
    await expectGuarded(() => wageService.endLine(editor, 10, { effectiveTo: "2026-03-15" }), () => expect(repo.setEffectiveTo).toHaveBeenCalledWith(10, "2026-03-15", expect.anything()));
    expect(checkedMonths()[0][0]).toBe("2026-03");
  });

  it("voidLine: every month the voided line covered (no line is reopened)", async () => {
    repo.getLine.mockResolvedValue(line({ effectiveFrom: "2026-02-01", effectiveTo: "2026-04-30" }));
    repo.listLinesOfHead.mockResolvedValue([line({ effectiveFrom: "2026-02-01", effectiveTo: "2026-04-30" })]);
    await expectGuarded(() => wageService.voidLine(editor, 10), () => expect(repo.voidLine).toHaveBeenCalledTimes(1));
    expect(checkedMonths()).toEqual([["2026-02", "2026-04"]]);
  });

  it("voidLine: a bounded line outside the locked month is allowed", async () => {
    repo.getLine.mockResolvedValue(line({ effectiveFrom: "2026-04-01", effectiveTo: "2026-04-30" }));
    repo.listLinesOfHead.mockResolvedValue([line({ effectiveFrom: "2026-04-01", effectiveTo: "2026-04-30" })]);
    conn = lockConn({ lockedMonths: ["2026-03"] });
    await wageService.voidLine(editor, 10);
    expect(repo.voidLine).toHaveBeenCalledTimes(1);
  });

  it("voidLine: B replaced A from 1 Feb and ended 28 Feb; voiding B reopens A (open-ended), so a locked March refuses it", async () => {
    const a = line({ id: 9, effectiveFrom: "2026-01-05", effectiveTo: "2026-01-31" });
    const b = line({ id: 10, effectiveFrom: "2026-02-01", effectiveTo: "2026-02-28", replacesLineId: 9 });
    repo.getLine.mockResolvedValue(b);
    repo.listLinesOfHead.mockResolvedValue([b, a]);
    await expectGuarded(() => wageService.voidLine(editor, 10), () => {
      expect(repo.voidLine).toHaveBeenCalledTimes(1);
      expect(repo.setEffectiveTo).toHaveBeenCalledWith(9, null, expect.anything()); // A reopened
    });
    expect(checkedMonths()[0][0]).toBe("2026-01"); // from the earlier start (A's) through today
  });

  it("copyFromPreviousTerm: from the new term's start", async () => {
    const previous = subject({ id: 30, status: "CLOSED", term_start: "2025-01-05", term_end: "2026-03-04" });
    repo.getSubject.mockImplementation(async (id) => (Number(id) === 30 ? previous : subject({ previous_employee_id: 30, term_start: "2026-03-05" })));
    repo.listLines.mockImplementation(async (id) => (Number(id) === 30 ? [line({ id: 1, employeeId: 30, effectiveFrom: "2025-01-05" })] : []));
    await expectGuarded(() => wageService.copyFromPreviousTerm(editor, 41), () =>
      expect(repo.insertLine).toHaveBeenCalledWith(expect.objectContaining({ employeeId: 41, effectiveFrom: "2026-03-05" }), expect.anything()),
    );
    expect(checkedMonths()[0][0]).toBe("2026-03");
  });
});
