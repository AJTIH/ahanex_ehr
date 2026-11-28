import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 })) },
}));

const { employmentService } = await import("@/features/employee/services/employmentService");
const { addDays } = await import("@/features/employee/rules/termRules");

let CAMPUS;
let actor;
let placement;
const cat = {};
beforeAll(async () => {
  CAMPUS = await campusId();
  actor = { id: null, activeCampusId: CAMPUS };
  const dept = await one("SELECT d.id, d.organization_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.id LIMIT 1", [CAMPUS]);
  const org = Number(dept.organization_id);
  const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
  placement = { organizationId: org, departmentId: Number(dept.id), designationId: desg };
  for (const stage of ["CONTRACT", "PERMANENT", "POST_RETIREMENT", "TRAINEE"]) cat[stage] = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = ? AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS, stage])).id);
});
afterAll(closePool);

async function person() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return result.insertId;
}
const engage = (personId, categoryId, startedOn = "2026-06-01") =>
  withTransaction((conn) => employmentService.engage(conn, actor, { personId, categoryId, startedOn, staffGroupId: null, ...placement }));
const issueNext = (employeeId, categoryId, termStart, action = "RENEW") => withTransaction((conn) => employmentService.issueNextTerm(conn, actor, { employeeId, action, categoryId, termStart }));
const term = (id) => one("SELECT id, status, closed_reason, employee_no, employment_id, DATE_FORMAT(term_start, '%Y-%m-%d') AS term_start, DATE_FORMAT(term_end, '%Y-%m-%d') AS term_end FROM employees WHERE id = ?", [id]);

describe("employmentService on MySQL", () => {
  it("issues unique Emp IDs and Emp Nos to 20 registrations running at the same time", async () => {
    const people = await Promise.all(Array.from({ length: 20 }, () => person()));
    const results = await Promise.all(people.map((personId) => engage(personId, cat.CONTRACT)));
    expect(new Set(results.map((r) => r.empId)).size).toBe(20);
    expect(new Set(results.map((r) => r.employeeNo)).size).toBe(20);
    const [[active]] = await db.query("SELECT COUNT(*) AS n FROM employees WHERE id IN (?) AND status = 'ACTIVE'", [results.map((r) => r.employeeId)]);
    expect(Number(active.n)).toBe(20);
  });

  it("gives the numbers back when the transaction rolls back (no gap from an error)", async () => {
    const [[before]] = await db.query("SELECT COALESCE(MAX(last_number), 0) AS n FROM document_sequences WHERE campus_id = ? AND document_type = 'EMP_ID'", [CAMPUS]);
    const personId = await person();
    await expect(
      withTransaction(async (conn) => {
        await employmentService.engage(conn, actor, { personId, categoryId: cat.CONTRACT, startedOn: "2026-06-01", staffGroupId: null, ...placement });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const [[after]] = await db.query("SELECT COALESCE(MAX(last_number), 0) AS n FROM document_sequences WHERE campus_id = ? AND document_type = 'EMP_ID'", [CAMPUS]);
    expect(Number(after.n)).toBe(Number(before.n));
    expect(await one("SELECT id FROM employments WHERE person_id = ?", [personId])).toBeNull();
  });

  it("two renewals of the same contract at the same time end with exactly one new term and one conflict", async () => {
    const { employeeId } = await engage(await person(), cat.CONTRACT, "2026-06-01");
    const outcomes = await Promise.allSettled([issueNext(employeeId, cat.CONTRACT, "2027-06-01"), issueNext(employeeId, cat.CONTRACT, "2027-06-01")]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((o) => o.status === "rejected");
    expect(rejected.reason).toMatchObject({ status: 409 });
    const old = await term(employeeId);
    expect(old).toMatchObject({ status: "CLOSED", closed_reason: "RENEWED", term_end: "2027-05-31" });
    const [[count]] = await db.query("SELECT COUNT(*) AS n, SUM(status = 'ACTIVE') AS active FROM employees WHERE employment_id = ?", [old.employment_id]);
    expect(Number(count.n)).toBe(2);
    expect(Number(count.active)).toBe(1);
  });

  it("renews, then converts: same Emp ID, new Emp No each time, linked terms, probation only at the start", async () => {
    const first = await engage(await person(), cat.CONTRACT, "2026-06-01");
    const second = await issueNext(first.employeeId, cat.CONTRACT, "2027-06-01");
    const third = await issueNext(second.employeeId, cat.PERMANENT, "2028-06-01", "CONVERT");
    expect(new Set([first.employeeNo, second.employeeNo, third.employeeNo]).size).toBe(3);
    const rows = await Promise.all([first, second, third].map((r) => term(r.employeeId)));
    expect(new Set(rows.map((r) => r.employment_id)).size).toBe(1);
    expect(rows.map((r) => r.status)).toEqual(["CLOSED", "CLOSED", "ACTIVE"]);
    expect(rows.map((r) => r.closed_reason)).toEqual(["RENEWED", "CONVERTED", null]);
    expect(rows[2].term_end).toBeNull();
    const [[prob]] = await db.query("SELECT COUNT(*) AS n FROM employee_probations WHERE employee_id IN (?)", [[first.employeeId, second.employeeId, third.employeeId]]);
    expect(Number(prob.n)).toBe(1);
    const [[linked]] = await db.query("SELECT previous_employee_id FROM employees WHERE id = ?", [third.employeeId]);
    expect(Number(linked.previous_employee_id)).toBe(second.employeeId);
  });

  it("allows six six-month post-retirement terms and refuses the seventh", async () => {
    const personId = await person();
    let current = await engage(personId, cat.POST_RETIREMENT, "2026-01-01");
    let start = "2026-01-01";
    for (let i = 1; i < 6; i += 1) {
      const end = (await term(current.employeeId)).term_end;
      start = addDays(end, 1);
      current = await issueNext(current.employeeId, cat.POST_RETIREMENT, start);
    }
    const end = (await term(current.employeeId)).term_end;
    await expect(issueNext(current.employeeId, cat.POST_RETIREMENT, addDays(end, 1))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("consultancy") });
    expect((await term(current.employeeId)).status).toBe("ACTIVE"); // the failed attempt rolled back completely
  });

  it("continues the Emp ID after training within the gap and opens a new one beyond it", async () => {
    const personId = await person();
    const training = await engage(personId, cat.TRAINEE, "2025-06-01");
    await withTransaction((conn) => employmentService.endEmployment(conn, actor, { employeeId: training.employeeId, leftOn: "2026-05-31", reason: "COMPLETED" }));
    const contract = await engage(personId, cat.CONTRACT, "2026-06-30");
    expect(contract.empId).toBe(training.empId);
    expect(contract.employmentId).toBe(training.employmentId);
    expect(await one("SELECT ended_on FROM employments WHERE id = ?", [contract.employmentId])).toMatchObject({ ended_on: null });

    const other = await person();
    const old = await engage(other, cat.TRAINEE, "2025-06-01");
    await withTransaction((conn) => employmentService.endEmployment(conn, actor, { employeeId: old.employeeId, leftOn: "2026-05-31", reason: "COMPLETED" }));
    const later = await engage(other, cat.CONTRACT, "2026-07-01");
    expect(later.empId).not.toBe(old.empId);
  });
});

describe("the same person registered twice at the same time", () => {
  it("ends with one open employment and one refusal, never two live Emp IDs", async () => {
    const personId = await person();
    const outcomes = await Promise.allSettled([engage(personId, cat.CONTRACT), engage(personId, cat.CONTRACT)]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((o) => o.status === "rejected").reason).toMatchObject({ status: 409 });
    const [[open]] = await db.query("SELECT COUNT(*) AS n FROM employments WHERE person_id = ? AND ended_on IS NULL", [personId]);
    expect(Number(open.n)).toBe(1);
  });
});
