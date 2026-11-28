import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as repo from "@/features/payroll/repositories/payrollPeriodRepository";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The callers outside the payroll module point the lock check at the TARGET department (design-hr-payroll-by-department 4.6), on MySQL. A fresh organization
// of the test campus with two fresh departments, Nursing and Housekeeping, each locked on its own for March 2026 in its own test. The hire goes through the
// real employmentService.engage (the new term, its assignment, its numbers and its audit row, all in one transaction), as employment-service.test.js does.
// Every lock is removed in its own test, and everything the test created is deleted at the end in foreign-key order (audit rows are append-only and stay).

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  // joiningBackdateMaxDays / joiningFutureMaxDays: the employee edit's joining-date window (the moved-joining-date case dates its change in early 2026).
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, joiningBackdateMaxDays: 3650, joiningFutureMaxDays: 30 })) },
}));

const { employmentService } = await import("@/features/employee/services/employmentService");
const { employeeService } = await import("@/features/employee/services/employeeService");

let CAMPUS;
let ACTOR;
let USER;
let DESIGNATION;
let CATEGORY;
let ORG;
let NURSING;
let HOUSEKEEPING;
const PERSONS = [];

const department = async (label) =>
  Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PC").slice(0, 28), unique(label)]))[0].insertId);

async function newPerson() {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Hire")]);
  PERSONS.push(Number(person.insertId));
  return Number(person.insertId);
}

// A hire into a department, dated in March 2026 (in the past, so every month from then to today is checked), in the guard's own transaction.
const hire = (personId, departmentId, startedOn = "2026-03-10") =>
  withTransaction((conn) => employmentService.engage(conn, ACTOR, { personId, organizationId: ORG, categoryId: CATEGORY, staffGroupId: null, startedOn, departmentId, designationId: DESIGNATION }));

const lock = (departmentId, month) => repo.insertLocked({ campusId: CAMPUS, organizationId: ORG, departmentId, month, startedBy: USER }, db);

// Runs `fn` with the given departments Locked for their months ([[departmentId, month]]), then removes the locks.
async function withLocks(locks, fn) {
  const ids = [];
  try {
    for (const [departmentId, month] of locks) ids.push(await lock(departmentId, month));
    await fn();
  } finally {
    for (const id of ids) await repo.deleteOpenable(id, db);
  }
}

beforeAll(async () => {
  CAMPUS = await campusId();
  ACTOR = { id: null, activeCampusId: CAMPUS };
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = user.id;
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  DESIGNATION = Number(desg.id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);
  ORG = Number((await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PCO"), "Payroll guard callers test"]))[0].insertId);
  NURSING = await department("Nursing");
  HOUSEKEEPING = await department("Housekeeping");
}, 60_000);

afterAll(async () => {
  try {
    const departments = [NURSING, HOUSEKEEPING].filter(Boolean);
    if (departments.length > 0) {
      // A period a failed test left behind (with its lines), then any history of these departments.
      const [left] = await db.query("SELECT id FROM payroll_periods WHERE department_id IN (?)", [departments]);
      for (const row of left) await repo.deleteOpenable(Number(row.id), db);
      await db.query("DELETE FROM payroll_period_events WHERE department_id IN (?)", [departments]);
    }
    if (PERSONS.length > 0) {
      const [terms] = await db.query("SELECT id FROM employees WHERE person_id IN (?)", [PERSONS]);
      const termIds = terms.map((row) => Number(row.id));
      if (termIds.length > 0) {
        await db.query("DELETE FROM employee_probations WHERE employee_id IN (?)", [termIds]);
        await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [termIds]);
        await db.query("DELETE FROM employees WHERE id IN (?)", [termIds]);
      }
      await db.query("DELETE FROM employments WHERE person_id IN (?)", [PERSONS]);
      await db.query("DELETE FROM persons WHERE id IN (?)", [PERSONS]);
    }
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    if (ORG) await db.execute("DELETE FROM organizations WHERE id = ?", [ORG]);
  } finally {
    await closePool();
  }
}, 60_000);

describe("a hire checks the department joined, not the whole organization (MySQL)", () => {
  it("a hire into Housekeeping is allowed while Nursing is Locked, and refused while Housekeeping is Locked", async () => {
    // Nursing is Locked for March 2026. The hire into Housekeeping (same organization) dated 10 March is allowed; a hire into Nursing itself is refused.
    await withLocks([[NURSING, "2026-03"]], async () => {
      const hired = await hire(await newPerson(), HOUSEKEEPING);
      expect(hired.employeeId).toBeGreaterThan(0);
      const assignment = await one("SELECT department_id, organization_id FROM employment_assignments WHERE employee_id = ?", [hired.employeeId]);
      expect({ departmentId: Number(assignment.department_id), organizationId: Number(assignment.organization_id) }).toEqual({ departmentId: HOUSEKEEPING, organizationId: ORG });

      const refusedPerson = await newPerson();
      await expect(hire(refusedPerson, NURSING)).rejects.toMatchObject({ code: "CONFLICT", month: "2026-03", payrollLocked: true });
      expect(await one("SELECT id FROM employments WHERE person_id = ?", [refusedPerson])).toBeNull(); // the refusal rolled the whole hire back
    });

    // Housekeeping is Locked for March 2026: the hire into it is refused with the plain message and nothing is written; a hire into Nursing (open now) is allowed.
    await withLocks([[HOUSEKEEPING, "2026-03"]], async () => {
      const refusedPerson = await newPerson();
      await expect(hire(refusedPerson, HOUSEKEEPING)).rejects.toThrow("Payroll for March 2026 is running or closed. This cannot change.");
      expect(await one("SELECT id FROM employments WHERE person_id = ?", [refusedPerson])).toBeNull();
      expect(await one("SELECT id FROM employees WHERE person_id = ?", [refusedPerson])).toBeNull();

      const hired = await hire(await newPerson(), NURSING);
      expect(hired.employeeId).toBeGreaterThan(0);
    });
  });
});

// Final fix wave Ruling 15: a moved joining date adds days to the term's FIRST assignment (the one that starts on the old joining date), which for a person
// who moved on is not the current department. Rani joined Nursing on 2 February 2026 and moved to Housekeeping on 1 April; HR moves her joining date to
// 12 January while Nursing's January is Locked. The edit runs through the real employeeService.update (it is refused before its first write).
describe("a moved joining date checks the department of the first assignment (MySQL)", () => {
  it("a joining date moved earlier is refused while the first department is Locked even after the person moved on", async () => {
    const personId = await newPerson();
    const termId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG, joinedOn: "2026-02-02", termStart: "2026-02-02" });
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, '2026-02-02', '2026-03-31'), (?, ?, ?, ?, '2026-04-01', NULL)",
      [termId, ORG, NURSING, DESIGNATION, termId, ORG, HOUSEKEEPING, DESIGNATION],
    );
    const [[person]] = await db.query("SELECT full_name FROM persons WHERE id = ?", [personId]);
    const editor = {
      id: USER,
      activeCampusId: Number(CAMPUS),
      permissions: new Map(),
      scopedPermissions: new Map([["HR.EMPLOYEE.EDIT", { organizationIds: new Set([ORG]), departmentIds: new Set(), self: false }]]),
      campusWideRoleCodes: [],
      sensitiveAccess: false,
    };
    const edit = { fullName: person.full_name, mobileNo: "", email: "", organizationId: ORG, departmentId: HOUSEKEEPING, designationId: DESIGNATION, staffGroupId: "", joinedOn: "2026-01-12", effectiveFrom: "", status: "ACTIVE", leftOn: "", endReason: "" };

    // Nursing (her first department) is Locked for January; Housekeeping (her current one) is open. The added days 12 Jan to 1 Feb are Nursing's: refused.
    await withLocks([[NURSING, "2026-01"]], async () => {
      await expect(employeeService.update(editor, termId, edit)).rejects.toMatchObject({ code: "CONFLICT", month: "2026-01", payrollLocked: true });
    });
    // Nothing moved: the joining date, the term start and the first assignment are as they were.
    const term = await one("SELECT DATE_FORMAT(joined_on, '%Y-%m-%d') AS joined_on, DATE_FORMAT(term_start, '%Y-%m-%d') AS term_start FROM employees WHERE id = ?", [termId]);
    expect(term).toEqual({ joined_on: "2026-02-02", term_start: "2026-02-02" });
    const firstStart = await one("SELECT DATE_FORMAT(MIN(effective_from), '%Y-%m-%d') AS start FROM employment_assignments WHERE employee_id = ?", [termId]);
    expect(firstStart.start).toBe("2026-02-02");
  }, 60_000);
});
