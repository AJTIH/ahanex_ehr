import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({ readTeamDayRows: vi.fn() }));
vi.mock("@/features/wage/repositories/wageRepository", () => ({ listLines: vi.fn() }));
vi.mock("@/features/payroll/repositories/payrollRunRepository", () => ({
  assignmentSpans: vi.fn(),
  listHeadNatures: vi.fn(),
  listUnpaidLeaveCodes: vi.fn(),
}));

const reader = await import("@/features/attendance/services/attendanceMonthReader");
const wageRepository = await import("@/features/wage/repositories/wageRepository");
const runRepo = await import("@/features/payroll/repositories/payrollRunRepository");
const { payrollCalcService, linesInForce, termWindow, NOTES } = await import("@/features/payroll/services/payrollCalcService");

// November 2026: 30 days.
const MONTH = "2026-11";
const ORG = 3; // the organization of the paying department
const DEPT = 30; // the department whose run is calculated
const NURSING = 31; // another department of the organization
const BASIC = 1;
const BONUS = 2;
const LOAN = 3;
const NOW = Date.parse("2026-12-15T06:00:00Z");
const dates = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);

const employee = (patch = {}) => ({ employeeId: 10, employmentId: 20, campusId: 1, status: "ACTIVE", termStart: "2026-01-05", termEnd: null, leftOn: null, startedOn: "2026-01-05", endedOn: null, ...patch });
const payLine = (id, payHeadId, headName, kind, amount, patch = {}) => ({ id, employeeId: 10, payHeadId, headName, kind, isCodeWage: false, amount, effectiveFrom: "2026-01-05", effectiveTo: null, voidedAt: null, replacesLineId: null, ...patch });
const basic = (amount = "30000.00", patch) => payLine(1, BASIC, "Basic", "EARNING", amount, patch);
const loan = (amount = "1500.00", patch) => payLine(3, LOAN, "Loan recovery", "DEDUCTION", amount, patch);
const row = (date, statusCode = "P") => ({ date, statusCode, status: "PRESENT", leave: null });
// Rows for the given dates; `codes` maps a date to its code (P otherwise).
const rowsFor = (list, codes = {}) => ({ rows: list.map((date) => row(date, codes[date] ?? "P")), summary: {} });
const span = (departmentId, from, to, assignmentId = 100, organizationId = ORG) => ({ assignmentId, departmentId, organizationId, from, to });

function setup({ lines = [basic(), loan()], spans = [span(DEPT, "2026-11-01", "2026-11-30")], month = rowsFor(dates), natures = new Map([[BASIC, "FIXED"], [BONUS, "VARIABLE"], [LOAN, "FIXED"]]) } = {}) {
  wageRepository.listLines.mockResolvedValue(lines);
  runRepo.assignmentSpans.mockResolvedValue(spans);
  runRepo.listHeadNatures.mockResolvedValue(natures);
  runRepo.listUnpaidLeaveCodes.mockResolvedValue(["LWP", "HD"]);
  reader.readTeamDayRows.mockImplementation(async ({ people }) => new Map(people.map((p) => [p.employmentId, month])));
}

const calc = (patch = {}, { month = MONTH, departmentId = DEPT, organizationId = ORG } = {}) =>
  payrollCalcService.calculateEmployee({ employee: employee(patch), month, departmentId, organizationId, nowMs: NOW });

beforeEach(() => {
  vi.clearAllMocks();
  setup();
});

describe("payrollCalcService.calculateEmployee", () => {
  it("30-day month, basic 30000.00, 2 loss-of-pay days -> gross 28000.00; deduction 1500.00 -> net 26500.00", async () => {
    setup({ month: rowsFor(dates, { "2026-11-09": "UA", "2026-11-10": "A" }) });
    const { line, items } = await calc();
    // Loss of pay alone keeps the line OK; the note says how many days.
    expect(line).toMatchObject({ employeeId: 10, employmentId: 20, assignmentId: 100, daysInPeriod: 30, paidDays: 28, lopDays: 2, gross: "28000.00", deductions: "1500.00", net: "26500.00", status: "OK", note: "2 loss-of-pay day(s)" });
    expect(items).toEqual([
      { payHeadId: BASIC, headName: "Basic", kind: "EARNING", amount: "28000.00" },
      { payHeadId: LOAN, headName: "Loan recovery", kind: "DEDUCTION", amount: "1500.00" },
    ]);
  });

  it("joined on day 11 -> daysInPeriod 30, paidDays 20 (only the days in the employment), the attendance read starts on the joining day", async () => {
    setup({ spans: [span(DEPT, "2026-11-11", "2026-11-30")], month: rowsFor(dates.slice(10)) });
    const { line } = await calc({ termStart: "2026-11-11", startedOn: "2026-11-11" });
    expect(line).toMatchObject({ daysInPeriod: 30, paidDays: 20, lopDays: 0, gross: "20000.00", status: "OK" });
    expect(reader.readTeamDayRows.mock.calls[0][0].people).toEqual([{ employmentId: 20, organizationId: ORG, startedOn: "2026-11-11", endedOn: "2026-11-30" }]);
    expect(runRepo.assignmentSpans).toHaveBeenCalledWith(10, "2026-11-11", "2026-11-30");
  });

  it("left on day 20 -> only the days up to leaving count", async () => {
    setup({ spans: [span(DEPT, "2026-11-01", "2026-11-20")], month: rowsFor(dates.slice(0, 20)) });
    const { line } = await calc({ status: "LEFT", leftOn: "2026-11-20", endedOn: "2026-11-20" });
    expect(line).toMatchObject({ daysInPeriod: 30, paidDays: 20, gross: "20000.00" });
  });

  // Design-hr-payroll-by-department 4.3: one payslip, paid by the department of the last employed day. October 2026 has 31 days.
  it("Rani (Nursing to ICU on 12 Oct) in ICU's run: 31 days counted, monthly items taken once", async () => {
    const october = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    setup({
      spans: [span(NURSING, "2026-10-01", "2026-10-11", 100), span(DEPT, "2026-10-12", "2026-10-31", 101)],
      month: rowsFor(october),
      lines: [basic("31000.00"), payLine(2, BONUS, "Night duty", "EARNING", "2000.00"), loan()],
    });
    const { line, items } = await calc({}, { month: "2026-10" });
    expect(line).toMatchObject({ daysInPeriod: 31, paidDays: 31, lopDays: 0, gross: "33000.00", deductions: "1500.00", net: "31500.00", assignmentId: 101, status: "OK", note: null });
    // Each head exactly once: the fixed head on all 31 days, the variable earning and the deduction as entered.
    expect(items).toEqual([
      { payHeadId: BASIC, headName: "Basic", kind: "EARNING", amount: "31000.00" },
      { payHeadId: LOAN, headName: "Loan recovery", kind: "DEDUCTION", amount: "1500.00" },
      { payHeadId: BONUS, headName: "Night duty", kind: "EARNING", amount: "2000.00" },
    ]);
    // The attendance is read for the whole month (the 11 Nursing days included): Nursing and ICU are one organization, so one calendar.
    expect(reader.readTeamDayRows.mock.calls[0][0].people).toEqual([{ employmentId: 20, organizationId: ORG, startedOn: "2026-10-01", endedOn: "2026-10-31" }]);
    expect(reader.readTeamDayRows).toHaveBeenCalledTimes(1); // both departments are in one organization: one calendar
    expect(runRepo.assignmentSpans).toHaveBeenCalledWith(10, "2026-10-01", "2026-10-31");
  });

  it("Rani: a loss-of-pay day spent in Nursing (5 Oct) is counted on ICU's line", async () => {
    const october = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    setup({ spans: [span(NURSING, "2026-10-01", "2026-10-11", 100), span(DEPT, "2026-10-12", "2026-10-31", 101)], month: rowsFor(october, { "2026-10-05": "UA" }), lines: [basic("31000.00")] });
    const { line } = await calc({}, { month: "2026-10" });
    expect(line).toMatchObject({ daysInPeriod: 31, paidDays: 30, lopDays: 1, gross: "30000.00", assignmentId: 101, status: "OK", note: NOTES.lop(1) });
  });

  it("a person in one department the whole month is unchanged from today", async () => {
    setup({ lines: [basic(), payLine(2, BONUS, "Night duty", "EARNING", "2000.00"), loan()], month: rowsFor(dates, { "2026-11-09": "UA", "2026-11-10": "A" }) });
    const { line, items } = await calc();
    expect(line).toMatchObject({ employeeId: 10, employmentId: 20, assignmentId: 100, daysInPeriod: 30, paidDays: 28, lopDays: 2, gross: "30000.00", deductions: "1500.00", net: "28500.00", status: "OK", note: NOTES.lop(2) });
    expect(items).toEqual([
      { payHeadId: BASIC, headName: "Basic", kind: "EARNING", amount: "28000.00" },
      { payHeadId: LOAN, headName: "Loan recovery", kind: "DEDUCTION", amount: "1500.00" },
      { payHeadId: BONUS, headName: "Night duty", kind: "EARNING", amount: "2000.00" },
    ]);
    expect(reader.readTeamDayRows.mock.calls[0][0].people).toEqual([{ employmentId: 20, organizationId: ORG, startedOn: "2026-11-01", endedOn: "2026-11-30" }]);
  });

  // The calendar is PER ORGANIZATION (owner decision 2026-11-26): each day is read under the organization the person was in that day, the line is still one.
  describe("a move between organizations in the month (the calendar is per organization)", () => {
    const HOSPITAL = 9; // the organization Rani leaves
    const october = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    // The same October as each organization's calendar reads it: 5 Oct is the Hospital's holiday (H), a plain absence (UA) under the College's rules, and
    // 20 Oct is an absence in both.
    const hospitalMonth = rowsFor(october, { "2026-10-05": "H", "2026-10-20": "UA" });
    const collegeMonth = rowsFor(october, { "2026-10-05": "UA", "2026-10-20": "UA" });
    const byOrganization = (months) => async ({ people }) => new Map(people.filter((p) => months.has(p.organizationId)).map((p) => [p.employmentId, months.get(p.organizationId)]));
    const move = [span(77, "2026-10-01", "2026-10-11", 100, HOSPITAL), span(DEPT, "2026-10-12", "2026-10-31", 101)];

    it("Rani (Hospital until 11 Oct, College from 12 Oct, paid by the College): 5 Oct is the Hospital's holiday, 20 Oct is a College absence", async () => {
      setup({ spans: move, lines: [basic("31000.00")] });
      reader.readTeamDayRows.mockImplementation(byOrganization(new Map([[HOSPITAL, hospitalMonth], [ORG, collegeMonth]])));
      const { line } = await calc({}, { month: "2026-10" });
      // One calendar for the whole month (the College's) would make 5 Oct an absence too: 29 paid days. Each day under its own organization: 30.
      expect(line).toMatchObject({ daysInPeriod: 31, paidDays: 30, lopDays: 1, gross: "30000.00", assignmentId: 101, status: "OK", note: NOTES.lop(1) });
    });

    it("reads the attendance once per organization, each over its own first to last day, the Hospital's part first", async () => {
      setup({ spans: move, lines: [basic("31000.00")] });
      reader.readTeamDayRows.mockImplementation(byOrganization(new Map([[HOSPITAL, hospitalMonth], [ORG, collegeMonth]])));
      await calc({}, { month: "2026-10" });
      expect(reader.readTeamDayRows).toHaveBeenCalledTimes(2);
      expect(reader.readTeamDayRows.mock.calls.map(([call]) => call.people)).toEqual([
        [{ employmentId: 20, organizationId: HOSPITAL, startedOn: "2026-10-01", endedOn: "2026-10-11" }],
        [{ employmentId: 20, organizationId: ORG, startedOn: "2026-10-12", endedOn: "2026-10-31" }],
      ]);
    });

    it("when one organization's read gives nothing the line is an exception with every counted day loss of pay (as when there is no result at all)", async () => {
      setup({ spans: move, lines: [basic("31000.00")] });
      reader.readTeamDayRows.mockImplementation(byOrganization(new Map([[ORG, collegeMonth]]))); // the Hospital's read gives nothing
      const { line } = await calc({}, { month: "2026-10" });
      expect(line).toMatchObject({ status: "EXCEPTION", paidDays: 0, lopDays: 31 });
      expect(line.note).toContain(NOTES.NO_ATTENDANCE);
    });

    it("back in the first organization later (Hospital, College, Hospital): the Hospital is read over its first to last day and keeps only its own days", async () => {
      setup({
        spans: [span(77, "2026-10-01", "2026-10-10", 100, HOSPITAL), span(DEPT, "2026-10-11", "2026-10-20", 101), span(77, "2026-10-21", "2026-10-31", 102, HOSPITAL)],
        lines: [basic("31000.00")],
      });
      // 15 Oct (a College day) is an absence in the Hospital's read and a working day in the College's; 25 Oct (a Hospital day) the other way round.
      reader.readTeamDayRows.mockImplementation(
        byOrganization(new Map([[HOSPITAL, rowsFor(october, { "2026-10-15": "UA" })], [ORG, rowsFor(october, { "2026-10-25": "UA" })]])),
      );
      const { line } = await calc({}, { month: "2026-10" });
      expect(line).toMatchObject({ paidDays: 31, lopDays: 0, status: "OK", note: null });
      expect(reader.readTeamDayRows.mock.calls.map(([call]) => call.people)).toEqual([
        [{ employmentId: 20, organizationId: HOSPITAL, startedOn: "2026-10-01", endedOn: "2026-10-31" }],
        [{ employmentId: 20, organizationId: ORG, startedOn: "2026-10-11", endedOn: "2026-10-20" }],
      ]);
    });

    it("a chunk reads a second pass only for the people who changed organization", async () => {
      setup({ lines: [basic("31000.00")] });
      runRepo.assignmentSpans.mockImplementation(async (employeeId) => (employeeId === 10 ? [span(DEPT, "2026-10-01", "2026-10-31", 100)] : move));
      reader.readTeamDayRows.mockImplementation(byOrganization(new Map([[HOSPITAL, hospitalMonth], [ORG, collegeMonth]])));
      const results = await payrollCalcService.calculateEmployees({
        employees: [employee(), employee({ employeeId: 11, employmentId: 21 })],
        month: "2026-10",
        departmentId: DEPT,
        organizationId: ORG,
        nowMs: NOW,
      });
      expect(reader.readTeamDayRows.mock.calls.map(([call]) => call.people.map((p) => [p.employmentId, p.organizationId]))).toEqual([
        [[20, ORG], [21, HOSPITAL]],
        [[21, ORG]],
      ]);
      // The person who stayed in the College has both days as absences; the mover has 5 Oct as the Hospital's holiday.
      expect(results.map((r) => r.line.paidDays)).toEqual([29, 30]);
    });
  });

  it("net below zero -> EXCEPTION with the amounts still stored (never clipped)", async () => {
    setup({ lines: [basic("1000.00"), loan("5000.00")] });
    const { line } = await calc();
    expect(line).toMatchObject({ gross: "1000.00", deductions: "5000.00", net: "-4000.00", status: "EXCEPTION", note: NOTES.NEGATIVE_NET });
  });

  it("no pay lines -> gross 0.00, EXCEPTION 'No pay lines in force'", async () => {
    setup({ lines: [] });
    const { line, items } = await calc();
    expect(line).toMatchObject({ gross: "0.00", deductions: "0.00", net: "0.00", status: "EXCEPTION", note: "No pay lines in force" });
    expect(items).toEqual([]);
  });

  it("a voided line and a line that ended before the month are ignored, so the term has no pay lines in force", async () => {
    setup({ lines: [basic("30000.00", { voidedAt: "2026-02-01 10:00:00" }), loan("1500.00", { effectiveTo: "2026-10-31" })] });
    const { line } = await calc();
    expect(line).toMatchObject({ gross: "0.00", status: "EXCEPTION", note: NOTES.NO_PAY_LINES });
  });

  it("a VARIABLE earning is taken as entered, not prorated", async () => {
    setup({ lines: [basic(), payLine(2, BONUS, "Night duty", "EARNING", "2000.00")], month: rowsFor(dates, { "2026-11-09": "UA", "2026-11-10": "UA" }) });
    const { line, items } = await calc();
    expect(items.find((i) => i.payHeadId === BONUS).amount).toBe("2000.00");
    expect(line.gross).toBe("30000.00");
  });

  it("a half day loss of pay pays 0.5 and the fixed head is prorated on half days", async () => {
    setup({ month: rowsFor(dates, { "2026-11-09": "EGHD" }) });
    const { line } = await calc();
    expect(line).toMatchObject({ paidDays: 29.5, lopDays: 0.5, gross: "29500.00" });
  });

  it("unpaid leave from the leave type master (LWP) is loss of pay", async () => {
    const month = rowsFor(dates);
    month.rows[4] = { date: "2026-11-05", statusCode: "LWP", status: "ON_LEAVE", leave: { code: "LWP", tenths: 10, name: "Leave without pay" } };
    setup({ month });
    const { line } = await calc();
    expect(line).toMatchObject({ paidDays: 29, lopDays: 1, status: "OK" });
  });

  it("a day the month view did not settle (not rostered) is loss of pay and an EXCEPTION", async () => {
    setup({ month: rowsFor(dates, { "2026-11-03": "NR" }) });
    const { line } = await calc();
    expect(line).toMatchObject({ paidDays: 29, lopDays: 1, status: "EXCEPTION" });
    expect(line.note).toBe(`${NOTES.unsettled(1)}; ${NOTES.lop(1)}`); // the exception note comes first
  });

  it("no attendance result -> EXCEPTION, every counted day loss of pay, the run goes on", async () => {
    setup({ lines: [basic()] });
    reader.readTeamDayRows.mockResolvedValue(new Map());
    const { line } = await calc();
    expect(line).toMatchObject({ paidDays: 0, lopDays: 30, gross: "0.00", status: "EXCEPTION", note: `${NOTES.NO_ATTENDANCE}; ${NOTES.lop(30)}` });
  });

  it("no loss of pay -> no note on an OK line; a half day of loss of pay is noted as 0.5", async () => {
    expect((await calc()).line).toMatchObject({ status: "OK", note: null, lopDays: 0 });
    setup({ month: rowsFor(dates, { "2026-11-09": "EGHD" }) });
    expect((await calc()).line).toMatchObject({ status: "OK", note: "0.5 loss-of-pay day(s)" });
  });

  it("a term with no assignment in its window gets no VARIABLE earning and no deduction (zero-day line)", async () => {
    setup({ spans: [], lines: [basic(), payLine(2, BONUS, "Night duty", "EARNING", "2000.00"), loan()] });
    const { line, items } = await calc();
    expect(items).toEqual([{ payHeadId: BASIC, headName: "Basic", kind: "EARNING", amount: "0.00" }]);
    expect(line).toMatchObject({ paidDays: 0, gross: "0.00", deductions: "0.00", net: "0.00", status: "EXCEPTION", note: NOTES.NO_DAYS });
    expect(reader.readTeamDayRows).not.toHaveBeenCalled();
  });

  it("a raise dated after the leaving day does not beat the line in force while employed", async () => {
    setup({
      spans: [span(DEPT, "2026-11-01", "2026-11-20")],
      month: rowsFor(dates.slice(0, 20)),
      lines: [basic("30000.00", { id: 1 }), basic("45000.00", { id: 7, effectiveFrom: "2026-11-25" })],
    });
    const { line, items } = await calc({ status: "LEFT", leftOn: "2026-11-20", endedOn: "2026-11-20" });
    expect(items.find((i) => i.payHeadId === BASIC).amount).toBe("20000.00"); // 30000 x 20 / 30, not the later 45000
    expect(line.gross).toBe("20000.00");
  });

  it("a line that ended before the joining day does not count", async () => {
    setup({ spans: [span(DEPT, "2026-11-11", "2026-11-30")], month: rowsFor(dates.slice(10)), lines: [loan("1500.00", { effectiveTo: "2026-11-05" })] });
    const { line } = await calc({ termStart: "2026-11-11", startedOn: "2026-11-11" });
    expect(line).toMatchObject({ deductions: "0.00", status: "EXCEPTION", note: NOTES.NO_PAY_LINES });
  });

  it("days of the window outside every assignment are not counted (an ACTIVE term whose only assignment ends on 20 Nov)", async () => {
    setup({ spans: [span(DEPT, "2026-11-01", "2026-11-20")], lines: [basic(), loan()] });
    const { line } = await calc();
    expect(line).toMatchObject({ daysInPeriod: 30, paidDays: 20, lopDays: 0, gross: "20000.00", deductions: "1500.00", assignmentId: 100, status: "OK" });
  });

  it("refuses a month that is not YYYY-MM", async () => {
    await expect(payrollCalcService.calculateEmployee({ employee: employee(), month: "2026-13", departmentId: DEPT, organizationId: ORG })).rejects.toThrow();
  });
});

describe("payrollCalcService.calculateEmployees", () => {
  it("one attendance read for the chunk, results in input order", async () => {
    const results = await payrollCalcService.calculateEmployees({ employees: [employee(), employee({ employeeId: 11, employmentId: 21 })], month: MONTH, departmentId: DEPT, organizationId: ORG, nowMs: NOW });
    expect(results.map((r) => r.line.employeeId)).toEqual([10, 11]);
    expect(reader.readTeamDayRows).toHaveBeenCalledTimes(1);
    expect(reader.readTeamDayRows.mock.calls[0][0].people.map((p) => p.employmentId)).toEqual([20, 21]);
  });

  it("two terms of one employment in the month stay two lines (the rule is per term), with one attendance read over both windows", async () => {
    runRepo.assignmentSpans.mockImplementation(async (employeeId) =>
      employeeId === 10 ? [span(DEPT, "2026-11-01", "2026-11-10", 100)] : [span(DEPT, "2026-11-11", "2026-11-30", 200)],
    );
    const first = employee({ status: "CLOSED", termEnd: "2026-11-10" });
    const second = employee({ employeeId: 11, termStart: "2026-11-11" });
    const results = await payrollCalcService.calculateEmployees({ employees: [first, second], month: MONTH, departmentId: DEPT, organizationId: ORG, nowMs: NOW });
    expect(results.map((r) => [r.line.employeeId, r.line.paidDays, r.line.assignmentId])).toEqual([[10, 10, 100], [11, 20, 200]]);
    expect(reader.readTeamDayRows.mock.calls[0][0].people).toEqual([{ employmentId: 20, organizationId: ORG, startedOn: "2026-11-01", endedOn: "2026-11-30" }]);
  });

  it("an empty chunk reads nothing", async () => {
    expect(await payrollCalcService.calculateEmployees({ employees: [], month: MONTH, departmentId: DEPT, organizationId: ORG })).toEqual([]);
    expect(reader.readTeamDayRows).not.toHaveBeenCalled();
  });
});

describe("termWindow and linesInForce", () => {
  const bounds = { first: "2026-11-01", last: "2026-11-30", days: dates };

  it("a closed term ends on its term end; an active term ignores a planned term end", () => {
    expect(termWindow(employee({ status: "CLOSED", termEnd: "2026-11-14" }), bounds)).toEqual({ from: "2026-11-01", to: "2026-11-14" });
    expect(termWindow(employee({ termEnd: "2026-11-14" }), bounds)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(termWindow(employee({ termStart: "2026-12-01" }), bounds)).toBeNull();
  });

  it("two lines of one head in the month -> the newest (by start day) counts", () => {
    const lines = [basic("30000.00", { id: 1, effectiveTo: "2026-11-14" }), basic("33000.00", { id: 5, effectiveFrom: "2026-11-15" })];
    expect(linesInForce(lines, { status: "ACTIVE", termEnd: null, leftOn: null }, bounds).map((l) => l.amount)).toEqual(["33000.00"]);
  });
});
