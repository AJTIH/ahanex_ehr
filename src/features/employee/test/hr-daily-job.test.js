import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction } from "../../../../test-support/actors.js";

vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/employee/repositories/jobRunRepository", () => ({ claimRun: vi.fn(), finishRun: vi.fn(), listActiveCampusIds: vi.fn() }));
vi.mock("@/features/employee/repositories/scheduledTermRepository", () => ({ listDue: vi.fn(), getForUpdate: vi.fn() }));
vi.mock("@/features/employee/services/scheduledTermService", () => ({ scheduledTermService: { markDoneBySystem: vi.fn(), markFailedBySystem: vi.fn(), markCancelledBySystem: vi.fn() } }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ getTermForUpdate: vi.fn(), listExpiredTraineeTerms: vi.fn(), countOpenEndedTraineeTerms: vi.fn() }));
vi.mock("@/features/employee/repositories/probationRepository", () => ({ listAutoConfirmCandidates: vi.fn() }));
vi.mock("@/features/employee/services/employmentService", () => ({ employmentService: { issueNextTerm: vi.fn(), endEmployment: vi.fn() } }));
vi.mock("@/features/employee/services/probationService", () => ({ probationService: { autoConfirm: vi.fn() } }));

const { withTransaction } = await import("@/lib/db/transaction");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const jobRuns = await import("@/features/employee/repositories/jobRunRepository");
const scheduled = await import("@/features/employee/repositories/scheduledTermRepository");
const { scheduledTermService: svc } = await import("@/features/employee/services/scheduledTermService");
const { logger } = await import("@/lib/logger");
const { errors } = await import("@/lib/errors");
const rowArg = (id) => expect.objectContaining({ id });
const employments = await import("@/features/employee/repositories/employmentRepository");
const probations = await import("@/features/employee/repositories/probationRepository");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { probationService } = await import("@/features/employee/services/probationService");
const { runHrDaily } = await import("@/features/employee/services/hrDailyJob");

const NOW = new Date("2026-08-10T06:00:00Z"); // 2026-08-10 in Asia/Kolkata
const TODAY = "2026-08-10";
const ACTOR = { id: null, activeCampusId: 1 };
const ALL_ON = { autoRenewEnabled: true, probationAutoConfirmEnabled: true, probationAutoConfirmDays: 7, autoCloseTraineeEnabled: true };
const row = (patch = {}) => ({ id: 5, campus_id: 1, employee_id: 40, action: "RENEW", category_id: 9, term_start: TODAY, status: "PENDING", ...patch });
const activeTerm = (patch = {}) => ({ id: 40, campus_id: 1, status: "ACTIVE", ...patch });
const ZERO = { renewalsDone: 0, renewalsFailed: 0, renewalsCancelled: 0, confirmed: 0, closed: 0, skippedNoEnd: 0, confirmFailed: 0, closeFailed: 0 };

// A scheduled row is listed by listDue and re-read (locked) by getForUpdate; tests set both from the same object.
function due(...rows) {
  scheduled.listDue.mockResolvedValue(rows);
  scheduled.getForUpdate.mockImplementation(async (id) => rows.find((r) => r.id === id) ?? null);
}

beforeEach(() => {
  vi.resetAllMocks();
  withTransaction.mockImplementation(fakeWithTransaction);
  hrPolicyService.getPolicy.mockResolvedValue(ALL_ON);
  jobRuns.claimRun.mockResolvedValue(77);
  jobRuns.listActiveCampusIds.mockResolvedValue([1]);
  scheduled.listDue.mockResolvedValue([]);
  svc.markDoneBySystem.mockResolvedValue(true);
  svc.markFailedBySystem.mockResolvedValue(true);
  svc.markCancelledBySystem.mockResolvedValue(true);
  employments.getTermForUpdate.mockResolvedValue(activeTerm());
  employments.listExpiredTraineeTerms.mockResolvedValue([]);
  employments.countOpenEndedTraineeTerms.mockResolvedValue(0);
  probations.listAutoConfirmCandidates.mockResolvedValue([]);
  employmentService.issueNextTerm.mockResolvedValue({ employeeId: 41, employeeNo: 311 });
  probationService.autoConfirm.mockResolvedValue(true);
});

describe("runHrDaily: bookkeeping", () => {
  it("claims today's run (hospital date), runs, and finishes OK with the agreed summary", async () => {
    const result = await runHrDaily({ now: NOW });
    expect(jobRuns.claimRun).toHaveBeenCalledWith("hr-daily", TODAY);
    expect(jobRuns.finishRun).toHaveBeenCalledWith(77, { status: "OK", summary: ZERO, errorMessage: null });
    expect(result).toEqual({ ran: true, summary: ZERO, status: "OK" });
  });

  it("uses the Indian date: 20:00 UTC on the 9th is already the 10th", async () => {
    await runHrDaily({ now: new Date("2026-08-09T20:00:00Z") });
    expect(jobRuns.claimRun).toHaveBeenCalledWith("hr-daily", "2026-08-10");
  });

  it("a second run the same day is a no-op: claimRun gives null, nothing else is touched", async () => {
    jobRuns.claimRun.mockResolvedValue(null);
    await expect(runHrDaily({ now: NOW })).resolves.toEqual({ ran: false });
    expect(hrPolicyService.getPolicy).not.toHaveBeenCalled();
    expect(scheduled.listDue).not.toHaveBeenCalled();
    expect(jobRuns.finishRun).not.toHaveBeenCalled();
  });

  it("two concurrent runs: only the one that wins the claim does the work", async () => {
    jobRuns.claimRun.mockResolvedValueOnce(77).mockResolvedValueOnce(null);
    const [a, b] = await Promise.all([runHrDaily({ now: NOW }), runHrDaily({ now: NOW })]);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
    expect(jobRuns.finishRun).toHaveBeenCalledTimes(1);
  });

  it("an unexpected error aborts the run: finished FAILED with the message, nothing rethrown", async () => {
    scheduled.listDue.mockRejectedValue(new Error("db gone away"));
    const result = await runHrDaily({ now: NOW });
    expect(result).toMatchObject({ ran: true, status: "FAILED" });
    expect(jobRuns.finishRun).toHaveBeenCalledWith(77, expect.objectContaining({ status: "FAILED", errorMessage: "db gone away" }));
  });

  it("processes every active campus with its own System actor", async () => {
    jobRuns.listActiveCampusIds.mockResolvedValue([1, 2]);
    await runHrDaily({ now: NOW });
    expect(scheduled.listDue).toHaveBeenNthCalledWith(1, TODAY, 1);
    expect(scheduled.listDue).toHaveBeenNthCalledWith(2, TODAY, 2);
  });
});

describe("runHrDaily: switches", () => {
  it("each switch off: that action does nothing and its rows are untouched", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...ALL_ON, autoRenewEnabled: false, probationAutoConfirmEnabled: false, autoCloseTraineeEnabled: false });
    due(row());
    probations.listAutoConfirmCandidates.mockResolvedValue([{ employee_id: 40, ends_on: "2026-08-01" }]);
    employments.listExpiredTraineeTerms.mockResolvedValue([{ employee_id: 50, term_end: "2026-08-01" }]);
    const result = await runHrDaily({ now: NOW });
    expect(scheduled.listDue).not.toHaveBeenCalled();
    expect(probations.listAutoConfirmCandidates).not.toHaveBeenCalled();
    expect(employments.listExpiredTraineeTerms).not.toHaveBeenCalled();
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
    expect(probationService.autoConfirm).not.toHaveBeenCalled();
    expect(result.summary).toEqual(ZERO);
  });

  it("only the switched-on action runs", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...ALL_ON, autoRenewEnabled: false, autoCloseTraineeEnabled: false });
    await runHrDaily({ now: NOW });
    expect(probations.listAutoConfirmCandidates).toHaveBeenCalledWith(1, 7, TODAY);
    expect(scheduled.listDue).not.toHaveBeenCalled();
    expect(employments.listExpiredTraineeTerms).not.toHaveBeenCalled();
  });

  it("runs renewals, then probation, then trainees", async () => {
    const order = [];
    scheduled.listDue.mockImplementation(async () => (order.push("renewals"), []));
    probations.listAutoConfirmCandidates.mockImplementation(async () => (order.push("probation"), []));
    employments.listExpiredTraineeTerms.mockImplementation(async () => (order.push("trainee"), []));
    await runHrDaily({ now: NOW });
    expect(order).toEqual(["renewals", "probation", "trainee"]);
  });
});

describe("scheduled renewals", () => {
  it("executes a due row with the System actor and the row's own stored date, marks it DONE in the same transaction (Ruling R1)", async () => {
    due(row({ term_start: "2026-08-10" }));
    const result = await runHrDaily({ now: NOW });
    expect(employmentService.issueNextTerm).toHaveBeenCalledWith(TX, ACTOR, { employeeId: 40, action: "RENEW", categoryId: 9, termStart: "2026-08-10", scheduledTermId: 5 });
    expect(svc.markDoneBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), 41);
    expect(result.summary.renewalsDone).toBe(1);
  });

  it("locks the TERM before the scheduled row (deadlock avoidance)", async () => {
    due(row());
    const order = [];
    employments.getTermForUpdate.mockImplementation(async () => (order.push("term"), activeTerm()));
    scheduled.getForUpdate.mockImplementation(async () => (order.push("scheduled"), row()));
    await runHrDaily({ now: NOW });
    expect(order).toEqual(["term", "scheduled"]);
    expect(employments.getTermForUpdate).toHaveBeenCalledWith(40, TX);
  });

  it("a row due exactly 30 days ago is executed, with its stored date", async () => {
    due(row({ term_start: "2026-07-11" })); // 30 days before 2026-08-10
    await runHrDaily({ now: NOW });
    expect(employmentService.issueNextTerm).toHaveBeenCalledWith(TX, ACTOR, expect.objectContaining({ termStart: "2026-07-11" }));
    expect(svc.markFailedBySystem).not.toHaveBeenCalled();
  });

  it("a row due 31 days ago is NOT executed: FAILED 'not run in time'", async () => {
    due(row({ term_start: "2026-07-10" }));
    const result = await runHrDaily({ now: NOW });
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
    expect(svc.markFailedBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "Not run in time (more than 30 days after its start date)");
    expect(result.summary).toMatchObject({ renewalsDone: 0, renewalsFailed: 1 });
    expect(result.status).toBe("PARTIAL");
  });

  it("a term that is no longer ACTIVE (or is gone) -> CANCELLED, not executed, not a failure", async () => {
    due(row(), row({ id: 6, employee_id: 41 }));
    employments.getTermForUpdate.mockResolvedValueOnce(activeTerm({ status: "CLOSED" })).mockResolvedValueOnce(null);
    const result = await runHrDaily({ now: NOW });
    expect(svc.markCancelledBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "Term changed before the start date");
    expect(svc.markCancelledBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(6), "Term changed before the start date");
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
    expect(result.summary).toMatchObject({ renewalsCancelled: 2, renewalsFailed: 0 });
    expect(result.status).toBe("OK");
  });

  it("a row HR cancelled after the list was read is skipped (nothing executed, nothing counted)", async () => {
    scheduled.listDue.mockResolvedValue([row()]);
    scheduled.getForUpdate.mockResolvedValue(row({ status: "CANCELLED" }));
    const result = await runHrDaily({ now: NOW });
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
    expect(result.summary).toEqual(ZERO);
  });

  it("a refusal from issueNextTerm -> that row FAILED with the message (in a NEW transaction), and the loop continues", async () => {
    due(row(), row({ id: 6, employee_id: 41 }));
    employmentService.issueNextTerm.mockRejectedValueOnce(errors.validation("Choose an active employment category.")).mockResolvedValueOnce({ employeeId: 99, employeeNo: 400 });
    const txCallsBefore = withTransaction.mock.calls.length;
    const result = await runHrDaily({ now: NOW });
    expect(svc.markFailedBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "Choose an active employment category.");
    expect(svc.markDoneBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(6), 99);
    expect(withTransaction.mock.calls.length - txCallsBefore).toBe(3); // row 5, its failure record, row 6
    expect(result.summary).toMatchObject({ renewalsDone: 1, renewalsFailed: 1 });
    expect(result.status).toBe("PARTIAL");
    expect(jobRuns.finishRun).toHaveBeenCalledWith(77, expect.objectContaining({ status: "PARTIAL" }));
  });

  it("truncates a long failure message to 200 characters", async () => {
    due(row());
    employmentService.issueNextTerm.mockRejectedValue(errors.validation("x".repeat(500)));
    await runHrDaily({ now: NOW });
    expect(svc.markFailedBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "x".repeat(200));
  });

  it("a deadlock on one row is recorded as FAILED and the run goes on", async () => {
    due(row(), row({ id: 6, employee_id: 41 }));
    employmentService.issueNextTerm.mockRejectedValueOnce(Object.assign(new Error("Deadlock found when trying to get lock; try restarting transaction"), { code: "ER_LOCK_DEADLOCK" }));
    const result = await runHrDaily({ now: NOW });
    expect(svc.markFailedBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "Unexpected error - see the worker log");
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ scheduledTermId: 5 }));
    expect(result.summary).toMatchObject({ renewalsDone: 1, renewalsFailed: 1 });
  });

  it("when markDone finds the row no longer pending the transaction fails (rolls back the new term) and the row is recorded as failed", async () => {
    due(row());
    svc.markDoneBySystem.mockResolvedValue(false);
    const result = await runHrDaily({ now: NOW });
    expect(result.summary.renewalsDone).toBe(0);
    expect(result.summary.renewalsFailed).toBe(1);
  });

  it("if the failure cannot be recorded either, the run still goes on and counts it failed", async () => {
    due(row(), row({ id: 6, employee_id: 41 }));
    employmentService.issueNextTerm.mockRejectedValueOnce(new Error("boom"));
    svc.markFailedBySystem.mockRejectedValueOnce(new Error("lock wait timeout"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runHrDaily({ now: NOW });
    spy.mockRestore();
    expect(result.summary).toMatchObject({ renewalsDone: 1, renewalsFailed: 1 });
  });

  it("an already-changed row (markFailed returns false for the stale path) is not counted", async () => {
    due(row({ term_start: "2026-06-01" }));
    svc.markFailedBySystem.mockResolvedValue(false);
    const result = await runHrDaily({ now: NOW });
    expect(result.summary.renewalsFailed).toBe(0);
  });
});

describe("the reason HR sees", () => {
  it("a business refusal (AppError) shows its own text; no log line", async () => {
    due(row());
    employmentService.issueNextTerm.mockRejectedValue(errors.conflict("This term was already changed. Refresh and check."));
    await runHrDaily({ now: NOW });
    expect(svc.markFailedBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "This term was already changed. Refresh and check.");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("any other error (a SQL / lock error) shows a fixed generic reason, never its text, and the full error is logged with the row id", async () => {
    due(row());
    const sqlError = Object.assign(new Error("Duplicate entry '5-1' for key 'uk_employees'"), { code: "ER_DUP_ENTRY" });
    employmentService.issueNextTerm.mockRejectedValue(sqlError);
    await runHrDaily({ now: NOW });
    expect(svc.markFailedBySystem).toHaveBeenCalledWith(TX, ACTOR, rowArg(5), "Unexpected error - see the worker log");
    expect(JSON.stringify(svc.markFailedBySystem.mock.calls)).not.toContain("Duplicate entry");
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), { error: sqlError, scheduledTermId: 5 });
  });
});

describe("probation auto-confirm", () => {
  it("passes the policy days and today to the candidate query and confirms each candidate on its end date, one transaction each", async () => {
    probations.listAutoConfirmCandidates.mockResolvedValue([
      { employee_id: 40, ends_on: "2026-07-31" },
      { employee_id: 41, ends_on: "2026-08-02" },
    ]);
    const result = await runHrDaily({ now: NOW });
    expect(probations.listAutoConfirmCandidates).toHaveBeenCalledWith(1, 7, TODAY);
    expect(probationService.autoConfirm).toHaveBeenNthCalledWith(1, TX, ACTOR, { employeeId: 40, confirmedOn: "2026-07-31" });
    expect(probationService.autoConfirm).toHaveBeenNthCalledWith(2, TX, ACTOR, { employeeId: 41, confirmedOn: "2026-08-02" });
    expect(result.summary.confirmed).toBe(2);
  });

  it("a candidate autoConfirm declines (false) is not counted", async () => {
    probations.listAutoConfirmCandidates.mockResolvedValue([{ employee_id: 40, ends_on: "2026-07-31" }]);
    probationService.autoConfirm.mockResolvedValue(false);
    expect((await runHrDaily({ now: NOW })).summary.confirmed).toBe(0);
  });

  it("an error on one candidate does not stop the others; the run is PARTIAL", async () => {
    probations.listAutoConfirmCandidates.mockResolvedValue([{ employee_id: 40, ends_on: "2026-07-31" }, { employee_id: 41, ends_on: "2026-08-02" }]);
    probationService.autoConfirm.mockRejectedValueOnce(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runHrDaily({ now: NOW });
    spy.mockRestore();
    expect(result.summary).toMatchObject({ confirmed: 1, confirmFailed: 1, closeFailed: 0, renewalsFailed: 0 });
    expect(result.status).toBe("PARTIAL");
    expect(jobRuns.finishRun).toHaveBeenCalledWith(77, expect.objectContaining({ summary: expect.objectContaining({ confirmFailed: 1 }) }));
  });
});

describe("trainee / NATS auto-close", () => {
  it("ends the employment on the term's own end date, reason COMPLETED, one transaction each", async () => {
    employments.listExpiredTraineeTerms.mockResolvedValue([{ employee_id: 50, term_end: "2026-07-31" }, { employee_id: 51, term_end: "2026-08-09" }]);
    const result = await runHrDaily({ now: NOW });
    expect(employments.listExpiredTraineeTerms).toHaveBeenCalledWith(1, TODAY);
    expect(employmentService.endEmployment).toHaveBeenNthCalledWith(1, TX, ACTOR, { employeeId: 50, leftOn: "2026-07-31", reason: "COMPLETED" });
    expect(employmentService.endEmployment).toHaveBeenNthCalledWith(2, TX, ACTOR, { employeeId: 51, leftOn: "2026-08-09", reason: "COMPLETED" });
    expect(result.summary.closed).toBe(2);
  });

  it("terms with no end date are only counted as skippedNoEnd, never closed", async () => {
    employments.countOpenEndedTraineeTerms.mockResolvedValue(3);
    const result = await runHrDaily({ now: NOW });
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
    expect(result.summary.skippedNoEnd).toBe(3);
  });

  it("a Contract past its end with no approved row is untouched: the trainee query is stage-limited and no worker path ends a Contract", async () => {
    // The Contract is neither listed (listExpiredTraineeTerms only returns TRAINEE/NATS) nor scheduled: nothing may be called.
    await runHrDaily({ now: NOW });
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
  });

  it("an error on one term does not stop the others; the run is PARTIAL", async () => {
    employments.listExpiredTraineeTerms.mockResolvedValue([{ employee_id: 50, term_end: "2026-07-31" }, { employee_id: 51, term_end: "2026-08-09" }]);
    employmentService.endEmployment.mockRejectedValueOnce(new Error("This term was already changed."));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runHrDaily({ now: NOW });
    spy.mockRestore();
    expect(result.summary).toMatchObject({ closed: 1, closeFailed: 1, confirmFailed: 0 });
    expect(result.status).toBe("PARTIAL");
  });
});
