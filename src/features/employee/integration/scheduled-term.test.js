import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as scheduledTermRepository from "@/features/employee/repositories/scheduledTermRepository";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 })) },
}));

const { employmentService } = await import("@/features/employee/services/employmentService");

let CAMPUS;
let USER;
let actor;
let placement;
let contract;
beforeAll(async () => {
  CAMPUS = await campusId();
  USER = Number((await one("SELECT id FROM users ORDER BY id LIMIT 1")).id);
  actor = { id: USER, activeCampusId: CAMPUS };
  const dept = await one("SELECT d.id, d.organization_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.id LIMIT 1", [CAMPUS]);
  const org = Number(dept.organization_id);
  const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
  placement = { organizationId: org, departmentId: Number(dept.id), designationId: desg };
  contract = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);
});
afterAll(closePool);

async function newTerm() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return withTransaction((conn) => employmentService.engage(conn, actor, { personId: result.insertId, categoryId: contract, startedOn: "2026-06-01", staffGroupId: null, ...placement }));
}
const schedule = (employeeId, termStart = "2027-06-01") => scheduledTermRepository.insert({ campusId: CAMPUS, employeeId, action: "RENEW", categoryId: contract, termStart, approvedBy: USER });
const statusOf = async (id) => (await one("SELECT status, reason, cancelled_by, result_employee_id FROM employee_scheduled_terms WHERE id = ?", [id]));
const termsOfEmployment = async (employmentId) => Number((await one("SELECT COUNT(*) AS n FROM employees WHERE employment_id = ?", [employmentId])).n);

describe("scheduled renewals on MySQL", () => {
  it("a renewal done by hand cancels the PENDING row and creates exactly one new term", async () => {
    const first = await newTerm();
    const id = await schedule(first.employeeId);
    expect(await one("SELECT status FROM employee_scheduled_terms WHERE id = ?", [id])).toMatchObject({ status: "PENDING" });
    const { employment_id: employmentId } = await one("SELECT employment_id FROM employees WHERE id = ?", [first.employeeId]);
    await withTransaction((conn) => employmentService.issueNextTerm(conn, actor, { employeeId: first.employeeId, action: "RENEW", categoryId: contract, termStart: "2027-06-01" }));
    expect(await statusOf(id)).toMatchObject({ status: "CANCELLED", reason: "Done by hand", cancelled_by: USER });
    expect(await termsOfEmployment(employmentId)).toBe(2);
  });

  it("the worker's run keeps the row it executes (scheduledTermId) and markDone then closes it", async () => {
    const first = await newTerm();
    const id = await schedule(first.employeeId);
    const next = await withTransaction(async (conn) => {
      const created = await employmentService.issueNextTerm(conn, actor, { employeeId: first.employeeId, action: "RENEW", categoryId: contract, termStart: "2027-06-01", scheduledTermId: id });
      expect(await scheduledTermRepository.markDone(id, created.employeeId, conn)).toBe(true);
      return created;
    });
    expect(await statusOf(id)).toMatchObject({ status: "DONE", result_employee_id: next.employeeId });
  });

  it("marking the employee as left cancels the PENDING row", async () => {
    const first = await newTerm();
    const id = await schedule(first.employeeId);
    await withTransaction((conn) => employmentService.endEmployment(conn, actor, { employeeId: first.employeeId, leftOn: "2026-12-31", reason: "RESIGNED" }));
    expect(await statusOf(id)).toMatchObject({ status: "CANCELLED", reason: "Done by hand" });
  });

  it("only one PENDING row per term; a cancelled one can be scheduled again; latestForTerms returns the PENDING row", async () => {
    const first = await newTerm();
    const id = await schedule(first.employeeId);
    await expect(schedule(first.employeeId)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await scheduledTermRepository.markCancelled(id, { reason: "Cancelled by HR", cancelledBy: USER })).toBe(true);
    expect(await scheduledTermRepository.markCancelled(id, { reason: "Cancelled by HR", cancelledBy: USER })).toBe(false); // no longer PENDING
    const again = await schedule(first.employeeId, "2027-07-01");
    const latest = await scheduledTermRepository.latestForTerms(CAMPUS, [first.employeeId], { sql: "1 = 1", params: [] });
    expect(latest).toHaveLength(1);
    expect(Number(latest[0].id)).toBe(again);
    expect(latest[0]).toMatchObject({ status: "PENDING", term_start: "2027-07-01" });
    // The data scope is applied in SQL: another organization sees nothing.
    expect(await scheduledTermRepository.latestForTerms(CAMPUS, [first.employeeId], { sql: "(e.organization_id IN (?))", params: [0] })).toHaveLength(0);
    expect(await scheduledTermRepository.latestForTerms(CAMPUS, [first.employeeId], { sql: "(e.organization_id IN (?))", params: [placement.organizationId] })).toHaveLength(1);
  });
});
