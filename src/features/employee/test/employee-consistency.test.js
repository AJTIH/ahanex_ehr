import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRangeOpenForDepartment: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/profile/services/profileService", () => ({ profileService: { bumpContactToken: vi.fn() } }));
vi.mock("@/features/employment-category/services/employmentCategoryService", () => ({ employmentCategoryService: { listActiveByStages: vi.fn() } }));
vi.mock("@/features/employee/services/employmentService", () => ({ employmentService: { engage: vi.fn(), endEmployment: vi.fn() } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ listTermsOfEmployment: vi.fn(), getTermForUpdate: vi.fn() }));
vi.mock("@/features/employee/repositories/employeeRepository", () => ({
  getEmployee: vi.fn(),
  updatePerson: vi.fn(),
  getPersonForUpdate: vi.fn(),
  updateEmployee: vi.fn(),
  insertAssignment: vi.fn(),
  closeOpenAssignment: vi.fn(),
  listByIds: vi.fn(),
}));

const employees = await import("@/features/employee/repositories/employeeRepository");
const employmentRepo = await import("@/features/employee/repositories/employmentRepository");
const { employeeService } = await import("@/features/employee/services/employeeService");

const actor = makeActor({ permissions: ["HR.EMPLOYEE.VIEW", "HR.EMPLOYEE.EDIT"] });
const current = () => ({ id: 40, campus_id: 1, person_id: 9, organization_id: 3, department_id: 30, designation_id: 6, staff_group_id: null, full_name: "Asha", mobile_no: null, email: null, employee_no: 310, joined_on: "2026-06-01", term_start: "2026-06-01", effective_from: "2026-06-01", status: "ACTIVE", left_on: null });
const same = { fullName: "Asha", mobileNo: "", email: "", organizationId: 3, departmentId: 30, designationId: 6, staffGroupId: "", joinedOn: "2026-06-01", effectiveFrom: "", status: "ACTIVE", leftOn: "", endReason: "" };

beforeEach(() => {
  vi.clearAllMocks();
  employees.getEmployee.mockResolvedValue(current());
  employmentRepo.getTermForUpdate.mockResolvedValue({ status: "ACTIVE" });
});

describe("employeeService.update racing a renewal or a leave", () => {
  it("locks the term and saves when it is still ACTIVE", async () => {
    await employeeService.update(actor, 40, same);
    expect(employmentRepo.getTermForUpdate).toHaveBeenCalledWith(40, expect.anything());
    expect(employees.updateEmployee).toHaveBeenCalledTimes(1);
  });

  it("refuses, and changes nothing, when the term was closed between the read and the write", async () => {
    employmentRepo.getTermForUpdate.mockResolvedValue({ status: "CLOSED" });
    await expect(employeeService.update(actor, 40, same)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("changed by someone else") });
    expect(employees.updatePerson).not.toHaveBeenCalled();
    expect(employees.updateEmployee).not.toHaveBeenCalled();
    expect(employees.insertAssignment).not.toHaveBeenCalled();
  });

  it("refuses when the term disappeared", async () => {
    employmentRepo.getTermForUpdate.mockResolvedValue(null);
    await expect(employeeService.update(actor, 40, same)).rejects.toMatchObject({ status: 409 });
  });
});

describe("employeeService.describe for records that still name an old term", () => {
  const row = (patch) => ({ id: 1, employee_no: 310, status: "ACTIVE", full_name: "Asha", department_name: "Nursing", employment_active: 1, ...patch });

  it("treats a renewed (CLOSED) term whose employment goes on as the same active person", async () => {
    employees.listByIds.mockResolvedValue([row({ id: 1, status: "CLOSED", employment_active: 1 })]);
    const result = await employeeService.describe(actor, [1]);
    expect(result.get(1)).toMatchObject({ active: true, employeeNo: 310 });
  });

  it("still marks someone who left as not active", async () => {
    employees.listByIds.mockResolvedValue([row({ id: 2, status: "LEFT", employment_active: 0 }), row({ id: 3, status: "ACTIVE", employment_active: undefined })]);
    const result = await employeeService.describe(actor, [2, 3]);
    expect(result.get(2).active).toBe(false);
    expect(result.get(3).active).toBe(true);
  });
});
