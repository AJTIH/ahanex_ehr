import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as scheduledTermRepository from "@/features/employee/repositories/scheduledTermRepository";
import * as probationRepository from "@/features/employee/repositories/probationRepository";
import { addDays } from "@/features/employee/rules/termRules";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { runHrDaily } = await import("@/features/employee/services/hrDailyJob");

// Test data lives in the past (2020) so the job, which scans the whole campus, never meets rows other test files create for 2026-2027.
const START = "2020-01-01";
const BASE = { reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, probationAutoConfirmDays: 7 };
const OFF = { autoRenewEnabled: false, probationAutoConfirmEnabled: false, autoCloseTraineeEnabled: false };

let CAMPUS;
let USER;
let actor;
let placement;
const cat = {};
beforeAll(async () => {
  CAMPUS = await campusId();
  USER = Number((await one("SELECT id FROM users ORDER BY id LIMIT 1")).id);
  actor = { id: null, activeCampusId: CAMPUS };
  const dept = await one("SELECT d.id, d.organization_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.id LIMIT 1", [CAMPUS]);
  const org = Number(dept.organization_id);
  const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
  placement = { organizationId: org, departmentId: Number(dept.id), designationId: desg };
  for (const stage of ["CONTRACT", "TRAINEE"]) cat[stage] = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = ? AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS, stage])).id);
});
beforeEach(async () => {
  await db.execute("DELETE FROM job_runs WHERE job_name = 'hr-daily'"); // one run per day: every test starts with a free day
  hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF });
});
afterAll(closePool);

async function engage(categoryId, startedOn = START) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return withTransaction((conn) => employmentService.engage(conn, actor, { personId: person.insertId, categoryId, startedOn, staffGroupId: null, ...placement }));
}
const termOf = (id) => one("SELECT e.id, e.status, e.employee_no, e.employment_id, DATE_FORMAT(e.term_start, '%Y-%m-%d') AS term_start, DATE_FORMAT(e.term_end, '%Y-%m-%d') AS term_end, DATE_FORMAT(e.left_on, '%Y-%m-%d') AS left_on, m.emp_id, m.end_reason, DATE_FORMAT(m.ended_on, '%Y-%m-%d') AS ended_on FROM employees e JOIN employments m ON m.id = e.employment_id WHERE e.id = ?", [id]);
const rowOf = (id) => one("SELECT status, reason, result_employee_id FROM employee_scheduled_terms WHERE id = ?", [id]);
const at = (day) => new Date(`${day}T06:00:00Z`); // 11:30 in Asia/Kolkata: the same calendar day there
const schedule = (employeeId, termStart) => scheduledTermRepository.insert({ campusId: CAMPUS, employeeId, action: "RENEW", categoryId: cat.CONTRACT, termStart, approvedBy: USER });

// A Contract with a stored end date and its first possible renewal day.
async function contractWithEnd(startedOn = START) {
  const first = await engage(cat.CONTRACT, startedOn);
  const { term_end: termEnd } = await termOf(first.employeeId);
  if (!termEnd) throw new Error("The test Contract category needs a term length.");
  return { first, nextStart: addDays(termEnd, 1) };
}

describe("hr daily job on MySQL: scheduled renewals", () => {
  it("executes a due renewal: old term CLOSED, new term ACTIVE with a new Emp No and the same Emp ID, row DONE", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF, autoRenewEnabled: true });
    const { first, nextStart } = await contractWithEnd();
    const id = await schedule(first.employeeId, nextStart);
    const result = await runHrDaily({ now: at(nextStart) });
    expect(result).toMatchObject({ ran: true });
    const done = await rowOf(id);
    expect(done).toMatchObject({ status: "DONE", reason: null });
    expect(Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'employee_scheduled_terms' AND entity_id = ? AND event_type = 'SCHEDULED_TERM_DONE' AND actor_user_id IS NULL", [id])).n)).toBe(1);
    const before = await termOf(first.employeeId);
    const after = await termOf(done.result_employee_id);
    expect(before.status).toBe("CLOSED");
    expect(after).toMatchObject({ status: "ACTIVE", term_start: nextStart });
    expect(Number(after.employee_no)).not.toBe(Number(before.employee_no));
    expect(Number(after.emp_id)).toBe(Number(before.emp_id));
    expect(Number(after.employment_id)).toBe(Number(before.employment_id));
    expect(await one("SELECT status, summary FROM job_runs WHERE job_name = 'hr-daily' ORDER BY id DESC LIMIT 1")).toMatchObject({ status: "OK" });
  });

  it("a row due exactly 30 days ago runs with its stored date; one due 31 days ago is FAILED 'not run in time' and nothing changes", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF, autoRenewEnabled: true });
    const a = await contractWithEnd();
    // a starts 2020-01-01, b starts 2020-04-01 (same term length, so b.nextStart is about 91 days after a.nextStart, never within 30).
    // Run 1 is on a.nextStart + 30: a is exactly 30 days old (executed), b.nextStart is still in the future (not due, not listed).
    // Run 2 is on b.nextStart + 31: b is exactly 31 days old (FAILED, not executed).
    const b = await contractWithEnd("2020-04-01");
    expect(b.nextStart > addDays(a.nextStart, 30)).toBe(true);
    const late = await schedule(a.first.employeeId, a.nextStart);
    const tooLate = await schedule(b.first.employeeId, b.nextStart);
    await runHrDaily({ now: at(addDays(a.nextStart, 30)) });
    expect(await rowOf(late)).toMatchObject({ status: "DONE" });
    expect(await termOf((await rowOf(late)).result_employee_id)).toMatchObject({ term_start: a.nextStart });
    await db.execute("DELETE FROM job_runs WHERE job_name = 'hr-daily'");
    const result = await runHrDaily({ now: at(addDays(b.nextStart, 31)) });
    expect(await rowOf(tooLate)).toMatchObject({ status: "FAILED", reason: "Not run in time (more than 30 days after its start date)" });
    expect((await termOf(b.first.employeeId)).status).toBe("ACTIVE");
    expect(result.status).toBe("PARTIAL");
  });

  it("a term already ended by hand when the row is due: the row is CANCELLED 'Term changed before the start date'", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF, autoRenewEnabled: true });
    const { first, nextStart } = await contractWithEnd();
    const id = await schedule(first.employeeId, nextStart);
    // Simulate a change that did not go through the manual path (which would already have cancelled the row).
    await db.execute("UPDATE employees SET status = 'LEFT', left_on = ? WHERE id = ?", [START, first.employeeId]);
    const result = await runHrDaily({ now: at(nextStart) });
    expect(await rowOf(id)).toMatchObject({ status: "CANCELLED", reason: "Term changed before the start date" });
    expect(result.summary.renewalsCancelled).toBeGreaterThanOrEqual(1);
  });

  it("a refused renewal is FAILED with the message and does not stop the next row", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF, autoRenewEnabled: true });
    const bad = await contractWithEnd();
    const good = await contractWithEnd();
    // A Trainee category is the wrong stage for a Contract renewal: issueNextTerm refuses it.
    const badId = await scheduledTermRepository.insert({ campusId: CAMPUS, employeeId: bad.first.employeeId, action: "RENEW", categoryId: cat.TRAINEE, termStart: bad.nextStart, approvedBy: USER });
    const goodId = await schedule(good.first.employeeId, good.nextStart);
    await runHrDaily({ now: at(bad.nextStart) });
    expect(await rowOf(badId)).toMatchObject({ status: "FAILED", reason: "Choose a category of the same stage." });
    expect(await rowOf(goodId)).toMatchObject({ status: "DONE" }); // the loop went on
    expect((await termOf(bad.first.employeeId)).status).toBe("ACTIVE");
  });

  it("a Contract past its end date with NO approved row is untouched, even with every switch on", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, autoRenewEnabled: true, probationAutoConfirmEnabled: true, autoCloseTraineeEnabled: true });
    const { first, nextStart } = await contractWithEnd();
    await runHrDaily({ now: at(addDays(nextStart, 5)) });
    expect(await termOf(first.employeeId)).toMatchObject({ status: "ACTIVE", left_on: null, ended_on: null });
  });
});

describe("hr daily job on MySQL: probation auto-confirm", () => {
  it("the query confirms nothing at endsOn + 7 and picks the term at endsOn + 8 (an extension pushes it out; a final review blocks it)", async () => {
    const { employeeId } = await engage(cat.CONTRACT);
    const probation = await probationRepository.getProbation(employeeId);
    const endsOn = addDays(probation.started_on, Number(probation.base_days) + Number(probation.extension_days) - 1);
    const listed = async (today) => (await probationRepository.listAutoConfirmCandidates(CAMPUS, 7, today)).some((c) => Number(c.employee_id) === employeeId);
    expect(await listed(addDays(endsOn, 7))).toBe(false);
    expect(await listed(addDays(endsOn, 8))).toBe(true);
    const row = (await probationRepository.listAutoConfirmCandidates(CAMPUS, 7, addDays(endsOn, 8))).find((c) => Number(c.employee_id) === employeeId);
    expect(row.ends_on).toBe(endsOn);
    // An extension recorded on day 6 of the grace period moves every date out.
    await probationRepository.addExtension(employeeId, 30, "OTHER", null, null);
    // The new end date is endsOn + 30; with the 7-day grace the term is first listed at (endsOn + 30) + 8 = endsOn + 38, not at + 37.
    expect(await listed(addDays(endsOn, 8))).toBe(false);
    expect(await listed(addDays(endsOn, 37))).toBe(false);
    expect(await listed(addDays(endsOn, 38))).toBe(true);
    // A final review blocks the automatic confirmation.
    await probationRepository.setReview(employeeId, "FINAL", endsOn, null);
    expect(await listed(addDays(endsOn, 38))).toBe(false); // listed on this very day without the review (see above)
  });

  it("the job confirms an overdue probation: confirmed_on = its end date, auto_confirmed = 1, ONE audit event, and a second day does nothing more", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF, probationAutoConfirmEnabled: true });
    const { employeeId } = await engage(cat.CONTRACT);
    const probation = await probationRepository.getProbation(employeeId);
    const endsOn = addDays(probation.started_on, Number(probation.base_days) - 1);
    const result = await runHrDaily({ now: at(addDays(endsOn, 8)) });
    expect(result.summary.confirmed).toBeGreaterThanOrEqual(1);
    expect(await one("SELECT DATE_FORMAT(confirmed_on, '%Y-%m-%d') AS confirmed_on, auto_confirmed FROM employee_probations WHERE employee_id = ?", [employeeId])).toMatchObject({ confirmed_on: endsOn, auto_confirmed: 1 });
    const audits = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'employee_probations' AND entity_id = ? AND actor_user_id IS NULL AND summary LIKE '%auto-confirmed after probation'", [employeeId]);
    expect(Number(audits.n)).toBe(1);
    await runHrDaily({ now: at(addDays(endsOn, 9)) });
    expect(Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'employee_probations' AND entity_id = ? AND actor_user_id IS NULL", [employeeId])).n)).toBe(1);
  });
});

describe("hr daily job on MySQL: Trainee auto-close", () => {
  it("a Trainee term past its end ends with left_on = term_end and the employment ends COMPLETED; one with no end date is skipped", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...BASE, ...OFF, autoCloseTraineeEnabled: true });
    const ended = await engage(cat.TRAINEE);
    const open = await engage(cat.TRAINEE);
    await db.execute("UPDATE employees SET term_end = '2020-06-30' WHERE id = ?", [ended.employeeId]);
    await db.execute("UPDATE employees SET term_end = NULL WHERE id = ?", [open.employeeId]);
    const result = await runHrDaily({ now: at("2020-07-01") });
    expect(await termOf(ended.employeeId)).toMatchObject({ status: "LEFT", left_on: "2020-06-30", end_reason: "COMPLETED", ended_on: "2020-06-30" });
    expect((await termOf(open.employeeId)).status).toBe("ACTIVE");
    expect(result.summary.closed).toBeGreaterThanOrEqual(1);
    expect(result.summary.skippedNoEnd).toBeGreaterThanOrEqual(1);
  });
});

describe("hr daily job on MySQL: one run per day", () => {
  it("two concurrent runs produce ONE run; a run the same day later is a no-op", async () => {
    const day = at("2020-03-03");
    const [a, b] = await Promise.all([runHrDaily({ now: day }), runHrDaily({ now: day })]);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
    expect(Number((await one("SELECT COUNT(*) AS n FROM job_runs WHERE job_name = 'hr-daily' AND run_date = '2020-03-03'")).n)).toBe(1);
    expect(await runHrDaily({ now: day })).toEqual({ ran: false });
    expect(await one("SELECT status FROM job_runs WHERE job_name = 'hr-daily' AND run_date = '2020-03-03'")).toMatchObject({ status: "OK" });
  });
});

describe("jobRunRepository worker helpers", () => {
  it("latestRunDate returns the newest run day or null, and failStaleRunning fails only RUNNING rows", async () => {
    const jobRunRepository = await import("@/features/employee/repositories/jobRunRepository");
    const JOB = "hr-worker-test";
    await db.execute("DELETE FROM job_runs WHERE job_name = ?", [JOB]);
    expect(await jobRunRepository.latestRunDate(JOB)).toBeNull();
    const a = await jobRunRepository.claimRun(JOB, "2020-02-01");
    await jobRunRepository.claimRun(JOB, "2020-02-02");
    await jobRunRepository.finishRun(a, { status: "OK" });
    expect(await jobRunRepository.latestRunDate(JOB)).toBe("2020-02-02");
    expect(await jobRunRepository.failStaleRunning(JOB, "The worker restarted while this run was in progress.")).toBe(1);
    const rows = await db.execute("SELECT run_date, status FROM job_runs WHERE job_name = ? ORDER BY run_date", [JOB]);
    expect(rows[0].map((r) => r.status)).toEqual(["OK", "FAILED"]);
    expect(await jobRunRepository.failStaleRunning(JOB, "x")).toBe(0);
    await db.execute("DELETE FROM job_runs WHERE job_name = ?", [JOB]);
  });
});
