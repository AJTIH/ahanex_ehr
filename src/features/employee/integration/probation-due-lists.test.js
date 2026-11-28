import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as probationRepository from "@/features/employee/repositories/probationRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { addDays, campusToday } from "@/features/employee/rules/termRules";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, joiningBackdateMaxDays: 30, joiningFutureMaxDays: 30 })) },
}));

const { employmentService } = await import("@/features/employee/services/employmentService");
const { employeeService } = await import("@/features/employee/services/employeeService");

// The "Probation confirmation" list, the "Renewal / Confirmation" list, their search and filters, and the stored probation end date (ends_on),
// against a real MySQL. Every person of this file carries TAG in the name, so the shared database's other employees never get in the way.
const TAG = unique("DUE");
const ALL = { sql: "1 = 1", params: [] };
const today = campusToday();

let CAMPUS;
let actor;
let placement;
let contractCategory;
let permanentCategory;
const emp = {};

const newPerson = async (label) => (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, `${TAG} ${label}`]))[0].insertId;
const engage = async (label, categoryId, startedOn) => {
  const personId = await newPerson(label);
  const made = await withTransaction((conn) => employmentService.engage(conn, { id: null, activeCampusId: CAMPUS }, { personId, categoryId, startedOn, staffGroupId: null, ...placement }));
  return { employeeId: Number(made.employeeId), employeeNo: Number(made.employeeNo), personId };
};
// Moves the probation so that it ends on `endDay` (start = end - (days - 1)); the stored ends_on follows by itself.
const endProbationOn = (employeeId, endDay) =>
  db.execute("UPDATE employee_probations SET started_on = DATE_SUB(?, INTERVAL (base_days + extension_days - 1) DAY) WHERE employee_id = ?", [endDay, employeeId]);
const dueRows = (filters = {}, { cutoff = addDays(today, 60), page = 1, pageSize = 50 } = {}) =>
  employeeRepository.listProbationsDue(CAMPUS, ALL, cutoff, page, pageSize, { q: TAG, ...filters });
const dueCount = (filters = {}, cutoff = addDays(today, 60)) => employeeRepository.countProbationsDue(CAMPUS, ALL, cutoff, { q: TAG, ...filters });

beforeAll(async () => {
  CAMPUS = await campusId();
  const dept = await one("SELECT d.id, d.organization_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.id LIMIT 1", [CAMPUS]);
  const org = Number(dept.organization_id);
  const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
  placement = { organizationId: org, departmentId: Number(dept.id), designationId: desg };
  contractCategory = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);
  permanentCategory = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);

  emp.overdue = await engage("Overdue", contractCategory, addDays(today, -200));
  emp.soon = await engage("Soon", contractCategory, addDays(today, -150));
  emp.later = await engage("Later", contractCategory, today);
  emp.confirmed = await engage("Confirmed", contractCategory, addDays(today, -170));
  emp.left = await engage("Left", contractCategory, addDays(today, -170));
  // A contract converted to Permanent: the new term has no probation, and the old term (CLOSED) keeps an unconfirmed one that must not be listed.
  const converted = await engage("Converted", contractCategory, addDays(today, -500));
  const permanentTerm = await withTransaction((conn) => employmentService.issueNextTerm(conn, { id: null, activeCampusId: CAMPUS }, { employeeId: converted.employeeId, action: "CONVERT", categoryId: permanentCategory, termStart: addDays(today, -300) }));
  emp.permanent = { employeeId: Number(permanentTerm.employeeId) };
  emp.closed = converted;
  await endProbationOn(converted.employeeId, addDays(today, -400));
  // One employee with a long, distinctive Emp No, so the Emp No search can be tested without matching digits in other names.
  const numberedPerson = await newPerson("Numbered");
  const numberedNo = 7_100_000_000 + Math.floor(Math.random() * 1_000_000);
  const numberedId = await createTestEmployee({ campusId: CAMPUS, personId: numberedPerson, organizationId: placement.organizationId, employeeNo: numberedNo, joinedOn: today });
  await db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days) VALUES (?, ?, 180)", [numberedId, today]);
  await endProbationOn(numberedId, addDays(today, 20));
  emp.numbered = { employeeId: numberedId, employeeNo: numberedNo };

  await endProbationOn(emp.overdue.employeeId, addDays(today, -5));
  await endProbationOn(emp.soon.employeeId, addDays(today, 10));
  await endProbationOn(emp.later.employeeId, addDays(today, 150)); // beyond the 60-day window
  await endProbationOn(emp.confirmed.employeeId, addDays(today, 3));
  await probationRepository.setConfirmed(emp.confirmed.employeeId, today, null);
  await endProbationOn(emp.left.employeeId, addDays(today, 3));
  await withTransaction((conn) => employmentService.endEmployment(conn, { id: null, activeCampusId: CAMPUS }, { employeeId: emp.left.employeeId, leftOn: today, reason: "COMPLETED" }));
});
afterAll(closePool);

describe("employee_probations.ends_on (migration 0070)", () => {
  it("is start + base days + extension - 1, kept by the database", async () => {
    const row = await one("SELECT DATE_FORMAT(started_on, '%Y-%m-%d') AS started_on, base_days, extension_days, DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on FROM employee_probations WHERE employee_id = ?", [emp.soon.employeeId]);
    expect(row.ends_on).toBe(addDays(row.started_on, Number(row.base_days) + Number(row.extension_days) - 1));
    expect(row.ends_on).toBe(addDays(today, 10));
  });

  it("moves when the probation is extended, and when its start moves", async () => {
    const { employeeId } = emp.soon;
    await probationRepository.addExtension(employeeId, 30, "REVIEW_PENDING", null, null);
    expect((await one("SELECT DATE_FORMAT(ends_on, '%Y-%m-%d') AS d FROM employee_probations WHERE employee_id = ?", [employeeId])).d).toBe(addDays(today, 40));
    await employmentRepository.moveProbationStart(employeeId, addDays(today, -100));
    expect((await one("SELECT DATE_FORMAT(ends_on, '%Y-%m-%d') AS d FROM employee_probations WHERE employee_id = ?", [employeeId])).d).toBe(addDays(today, -100 + 180 + 30 - 1));
    await endProbationOn(employeeId, addDays(today, 10)); // put it back for the list tests
  });

  it("cannot be written by hand, and has an index for the lists", async () => {
    await expect(db.execute("UPDATE employee_probations SET ends_on = '2030-01-01' WHERE employee_id = ?", [emp.soon.employeeId])).rejects.toBeTruthy();
    const index = await one("SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'employee_probations' AND index_name = 'idx_employee_probations_ends_on'");
    expect(Number(index.n)).toBeGreaterThan(0);
  });
});

describe("the Probation confirmation list (repository)", () => {
  it("lists open probations of ACTIVE terms ending inside the window, overdue ones too, soonest end first", async () => {
    const rows = await dueRows();
    expect(rows.map((r) => Number(r.id))).toEqual([emp.overdue.employeeId, emp.soon.employeeId, emp.numbered.employeeId]);
    expect(rows[0]).toMatchObject({ probation_ends_on: addDays(today, -5), full_name: `${TAG} Overdue` });
    expect(rows[1]).toMatchObject({ probation_ends_on: addDays(today, 10), extension_days: 30 }); // extended by the ends_on test above; the end date still follows start + days
    expect(rows[0].probation_started_on).toBe(addDays(addDays(today, -5), -179));
    expect(await dueCount()).toBe(3);
  });

  it("leaves out a confirmed probation, a term that ended, a probation beyond the window and a permanent employee", async () => {
    const ids = (await dueRows({}, { cutoff: addDays(today, 365) })).map((r) => Number(r.id));
    expect(ids).toContain(emp.later.employeeId); // inside a wider window
    expect(ids).not.toContain(emp.confirmed.employeeId);
    expect(ids).not.toContain(emp.left.employeeId);
    expect(ids).not.toContain(emp.closed.employeeId); // the contract term that was converted: CLOSED, its probation was never confirmed
    expect(ids).not.toContain(emp.permanent.employeeId); // the permanent term after the conversion has no probation
    expect(await dueCount({}, addDays(today, 365))).toBe(4);
  });

  it("searches by name and by Emp No, and treats % and _ literally", async () => {
    expect((await dueRows({ q: `${TAG} Soon` })).map((r) => Number(r.id))).toEqual([emp.soon.employeeId]);
    expect((await dueRows({ q: String(emp.numbered.employeeNo) })).map((r) => Number(r.id))).toEqual([emp.numbered.employeeId]);
    expect(await dueRows({ q: `${TAG}%` })).toHaveLength(0); // a literal percent sign after the tag matches nobody
    expect(await dueCount({ q: "%" })).toBe(0);
    // The tag reads "DUE_<digits>...": as a wildcard "DU_" would match it, as a literal underscore it matches nobody.
    expect(await dueCount({ q: `${TAG.slice(0, 2)}_` })).toBe(0);
    expect(await dueCount({ q: `${TAG.slice(0, 3)}_` })).toBe(3);
  });

  it("filters by organization, department and overdue-only", async () => {
    expect(await dueCount({ organizationId: placement.organizationId })).toBe(3);
    expect(await dueCount({ organizationId: placement.organizationId + 100_000 })).toBe(0);
    expect(await dueCount({ departmentId: placement.departmentId })).toBe(2); // the numbered employee has no placement
    expect(await dueCount({ departmentId: placement.departmentId + 100_000 })).toBe(0);
    expect((await dueRows({ overdueBefore: today })).map((r) => Number(r.id))).toEqual([emp.overdue.employeeId]);
    expect(await dueCount({ overdueBefore: today })).toBe(1);
  });

  it("pages, and the count always agrees with the rows", async () => {
    const first = await dueRows({}, { page: 1, pageSize: 1 });
    const second = await dueRows({}, { page: 2, pageSize: 1 });
    expect(first.map((r) => Number(r.id))).toEqual([emp.overdue.employeeId]);
    expect(second.map((r) => Number(r.id))).toEqual([emp.soon.employeeId]);
    expect((await dueRows({}, { page: 3, pageSize: 1 })).map((r) => Number(r.id))).toEqual([emp.numbered.employeeId]);
    expect(await dueRows({}, { page: 4, pageSize: 1 })).toHaveLength(0);
  });

  it("is cut to the data scope it is given", async () => {
    const none = { sql: "(e.organization_id IN (?))", params: [placement.organizationId + 100_000] };
    expect(await employeeRepository.listProbationsDue(CAMPUS, none, addDays(today, 60), 1, 50, { q: TAG })).toHaveLength(0);
    expect(await employeeRepository.countProbationsDue(CAMPUS, none, addDays(today, 60), { q: TAG })).toBe(0);
  });
});

describe("the Renewal / Confirmation list (repository)", () => {
  const renewals = (filters = {}) => employeeRepository.listRenewals(CAMPUS, ALL, addDays(today, 400), 1, 50, { q: TAG, ...filters });
  const renewalCount = (filters = {}) => employeeRepository.countRenewals(CAMPUS, ALL, addDays(today, 400), { q: TAG, ...filters });

  it("lists contract terms ending inside the window and filters them by stage, search and overdue-only", async () => {
    const all = await renewals();
    expect(all.length).toBeGreaterThanOrEqual(3); // the contracts; the permanent employee has no term end
    expect(all.map((r) => Number(r.id))).not.toContain(emp.permanent.employeeId);
    expect(await renewalCount()).toBe(all.length);
    expect(await renewalCount({ stage: "CONTRACT" })).toBe(all.length);
    expect(await renewalCount({ stage: "PERMANENT" })).toBe(0);
    expect((await renewals({ q: `${TAG} Soon` })).map((r) => Number(r.id))).toEqual([emp.soon.employeeId]);
    expect(await renewalCount({ overdueBefore: today })).toBe(0); // no term ends in the past
    expect(await renewalCount({ departmentId: placement.departmentId + 100_000 })).toBe(0);
  });
});

describe("the services as a signed-in person", () => {
  it("lists the probations with the search and the overdue filter, and returns what it resolved", async () => {
    const admin = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
    const everyone = await employeeService.listProbationsDue(admin, { q: TAG });
    expect(everyone.items.map((r) => Number(r.id))).toEqual([emp.overdue.employeeId, emp.soon.employeeId, emp.numbered.employeeId]);
    expect(everyone.items[0].daysLeft).toBe(-5);
    expect(everyone.items[1].daysLeft).toBe(10);
    expect(everyone.total).toBe(3);
    const overdueOnly = await employeeService.listProbationsDue(admin, { q: TAG, due: "OVERDUE" });
    expect(overdueOnly.items.map((r) => Number(r.id))).toEqual([emp.overdue.employeeId]);
    expect(overdueOnly.filters).toMatchObject({ q: TAG, due: "OVERDUE" });
    const junk = await employeeService.listProbationsDue(admin, { q: TAG, organizationId: "3; DROP TABLE employees", due: "later" });
    expect(junk.filters).toMatchObject({ organizationId: null, due: "ALL" });
    expect(junk.total).toBe(3);
  });

  it("refuses someone without the probation View right, and gives the filter lists to anyone who may see the list", async () => {
    const nobody = (await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'No rights', 'x', 'ACTIVE')", [unique("it_norights").toLowerCase()]))[0].insertId;
    const viewer = await actorFor(nobody, CAMPUS); // a login with no role at all
    await expect(employeeService.listProbationsDue(viewer, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employeeService.dueFilterOptions(viewer, "HR.PROBATION.VIEW")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const admin = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
    const options = await employeeService.dueFilterOptions(admin, "HR.PROBATION.VIEW");
    expect(options.organizations.length).toBeGreaterThan(0);
    expect(options.departments[0]).toEqual(expect.objectContaining({ id: expect.any(Number), name: expect.any(String), organizationId: expect.any(Number) }));
  });

  it("the entry screen gets the term length and probation flag of each category, and the probation days", async () => {
    const admin = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
    const options = await employeeService.formOptions(admin);
    const contract = options.categories.find((c) => c.id === contractCategory);
    expect(contract).toMatchObject({ stage: "CONTRACT", hasProbation: true });
    expect(contract.termMonths).toBeGreaterThan(0);
    expect(options.categories.find((c) => c.id === permanentCategory)).toMatchObject({ termMonths: null });
    expect(options.probationDays).toBe(180);
  });
});

describe("HR.PROBATION.ACCESS (migration 0071)", () => {
  it("exists, and every role that can view probations can open the menu", async () => {
    expect(await one("SELECT id FROM permissions WHERE code = 'HR.PROBATION.ACCESS'")).toBeTruthy();
    const [missing] = await db.query(
      `SELECT r.code FROM roles r
         JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions v ON v.id = rp.permission_id AND v.code = 'HR.PROBATION.VIEW'
        WHERE NOT EXISTS (SELECT 1 FROM role_permissions x JOIN permissions a ON a.id = x.permission_id AND a.code = 'HR.PROBATION.ACCESS' WHERE x.role_id = r.id)`,
    );
    expect(missing).toEqual([]);
  });
});
