import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as probationRepository from "@/features/employee/repositories/probationRepository";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 })) },
}));

const { employmentService } = await import("@/features/employee/services/employmentService");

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
  for (const stage of ["CONTRACT", "PERMANENT", "TRAINEE"]) cat[stage] = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = ? AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS, stage])).id);
});
afterAll(closePool);

async function person() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return result.insertId;
}
const engage = (personId, categoryId, startedOn = "2026-06-01") => withTransaction((conn) => employmentService.engage(conn, actor, { personId, categoryId, startedOn, staffGroupId: null, ...placement }));
const probationRows = async (ids) => (await db.query("SELECT employee_id FROM employee_probations WHERE employee_id IN (?)", [ids]))[0];

describe("probation rows on MySQL", () => {
  it("a new Contract joiner serves probation, a conversion to Permanent does not", async () => {
    const first = await engage(await person(), cat.CONTRACT);
    expect(await probationRows([first.employeeId])).toHaveLength(1);
    const row = await probationRepository.getProbation(first.employeeId);
    expect(row).toMatchObject({ started_on: "2026-06-01", base_days: 180, extension_days: 0, confirmed_on: null });
    const permanent = await withTransaction((conn) => employmentService.issueNextTerm(conn, actor, { employeeId: first.employeeId, action: "CONVERT", categoryId: cat.PERMANENT, termStart: "2027-06-01" }));
    expect(await probationRows([permanent.employeeId])).toHaveLength(0);
  });

  it("a trainee engaged as Contract serves probation, and a Trainee term has none", async () => {
    const personId = await person();
    const training = await engage(personId, cat.TRAINEE, "2025-06-01");
    expect(await probationRows([training.employeeId])).toHaveLength(0);
    await withTransaction((conn) => employmentService.endEmployment(conn, actor, { employeeId: training.employeeId, leftOn: "2026-05-31", reason: "COMPLETED" }));
    const contract = await engage(personId, cat.CONTRACT, "2026-06-15");
    expect(await probationRows([contract.employeeId])).toHaveLength(1);
  });

  it("extends, reviews and confirms through the repository, and the extension adds up", async () => {
    const { employeeId } = await engage(await person(), cat.CONTRACT);
    await probationRepository.addExtension(employeeId, 30, "REVIEW_PENDING", "first", null);
    await probationRepository.addExtension(employeeId, 20, "ABSENCE", null, null);
    await probationRepository.setReview(employeeId, "MID", "2026-08-30", null);
    await probationRepository.setReview(employeeId, "FINAL", "2026-10-30", null);
    await probationRepository.setConfirmed(employeeId, "2026-11-20", null);
    expect(await probationRepository.getProbation(employeeId)).toMatchObject({ extension_days: 50, extension_reason: "ABSENCE", extension_note: null, mid_review_done_on: "2026-08-30", final_review_done_on: "2026-10-30", confirmed_on: "2026-11-20" });
  });

  it("the database refuses an extension of more than 120 days", async () => {
    const { employeeId } = await engage(await person(), cat.CONTRACT);
    await expect(probationRepository.addExtension(employeeId, 121, "OTHER", null, null)).rejects.toBeTruthy();
  });

  it("only one probation exists per term", async () => {
    const { employeeId } = await engage(await person(), cat.CONTRACT);
    await expect(db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days) VALUES (?, '2026-06-01', 180)", [employeeId])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});
