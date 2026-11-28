import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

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
vi.mock("@/features/employee/repositories/employeeRepository", () => ({
  listEmployees: vi.fn(),
  countEmployees: vi.fn(),
  getEmployee: vi.fn(),
  findByNumber: vi.fn(),
  listAssignments: vi.fn(),
  insertPerson: vi.fn(),
  updatePerson: vi.fn(),
  getPersonForUpdate: vi.fn(),
  getPerson: vi.fn(),
  getStaffGroup: vi.fn(),
  listStaffGroups: vi.fn(),
  searchFormerPersons: vi.fn(),
  updateEmployee: vi.fn(),
  insertAssignment: vi.fn(),
  closeOpenAssignment: vi.fn(),
  getOrganization: vi.fn(),
  getDepartment: vi.fn(),
  getDesignation: vi.fn(),
  listOrganizations: vi.fn(),
  listDepartments: vi.fn(),
  listDesignations: vi.fn(),
  listByIds: vi.fn(),
  searchActive: vi.fn(),
}));

vi.mock("@/features/employee/repositories/employmentRepository", () => ({
  listTermsOfEmployment: vi.fn(),
  getTermForUpdate: vi.fn(async () => ({ status: "ACTIVE" })),
  getOpenAssignment: vi.fn(async () => ({ organization_id: 3, department_id: 30, designation_id: 50 })),
}));
vi.mock("@/features/employee/services/employmentService", () => ({ employmentService: { engage: vi.fn(), endEmployment: vi.fn() } }));
vi.mock("@/features/profile/services/profileService", () => ({ profileService: { bumpContactToken: vi.fn(), createInitial: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/hr-master/services/hrMasterService", () => ({ hrMasterService: { listActive: vi.fn() } }));
vi.mock("@/features/employment-category/services/employmentCategoryService", () => ({ employmentCategoryService: { listActiveByStages: vi.fn() } }));

const repo = await import("@/features/employee/repositories/employeeRepository");
const { auditService } = await import("@/services/auditService");
const employmentRepo = await import("@/features/employee/repositories/employmentRepository");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { employmentCategoryService } = await import("@/features/employment-category/services/employmentCategoryService");
const { profileService } = await import("@/features/profile/services/profileService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");
const { campusToday, addDays } = await import("@/features/employee/rules/termRules");
const { withTransaction } = await import("@/lib/db/transaction");
const { employeeService } = await import("@/features/employee/services/employeeService");

const ORG = 3;
const DEPT = 30;
const OTHER_DEPT = 31;
const DESIG = 50;
const OTHER_DESIG = 51;
const CATEGORY = 4;
const NEW_ORG = 4;
const NEW_ORG_DEPT = 45;

// Employee 41: organization 3, department 30, designation 50, current assignment since 2026-01-05.
const emp = (patch = {}) => ({
  id: 41, campus_id: 1, person_id: 7, organization_id: ORG, organization_name: "Dental College", employee_no: 7007, employment_id: 5, emp_id: 1005, staff_group_id: null, term_start: "2026-01-05",
  joined_on: "2026-01-05", status: "ACTIVE", left_on: null, full_name: "Asha Nair", mobile_no: null, email: null,
  assignment_id: 90, department_id: DEPT, department_name: "Human Resources", designation_id: DESIG, designation_name: "Manager",
  effective_from: "2026-01-05", ...patch,
});
const gone = (patch = {}) => emp({ status: "LEFT", left_on: "2026-06-30", ...patch });
const ASSIGNMENTS = [{ id: 90, department_name: "Human Resources", designation_name: "Manager", effective_from: "2026-01-05", effective_to: null }];

const TERMS = [{ employeeNo: 7007, stage: "PERMANENT", categoryName: "Permanent", termStart: "2026-01-05", termEnd: null, status: "ACTIVE", closedReason: null }];

const ALL_RIGHTS = ["HR.EMPLOYEE.ACCESS", "HR.EMPLOYEE.VIEW", "HR.EMPLOYEE.ADD", "HR.EMPLOYEE.EDIT"];
const manager = makeActor({ permissions: ALL_RIGHTS });
const scopedTo = (grant) => makeActor({ permissions: [], scoped: Object.fromEntries(ALL_RIGHTS.map((code) => [code, grant])) });

// The joining date is today (inside the policy window whenever the tests run).
const TODAY = campusToday();
const validCreate = {
  fullName: "Ravi Kumar", mobileNo: "9876543210", email: "", organizationId: ORG, departmentId: DEPT, designationId: DESIG, employmentCategoryId: CATEGORY, joinedOn: TODAY,
  gender: "MALE", bloodGroupId: 1, religionId: 2, gradeId: 3, isDoctor: false, permanent: { line1: "12 Temple Road", localityId: 5 }, presentSameAsPermanent: true,
};
const validUpdate = {
  fullName: "Asha Nair", mobileNo: "", email: "", organizationId: ORG, departmentId: DEPT, designationId: DESIG, staffGroupId: "",
  joinedOn: "2026-01-05", effectiveFrom: "", status: "ACTIVE", leftOn: "", endReason: "",
};
const leftUpdate = { ...validUpdate, status: "LEFT", leftOn: "2026-06-30", endReason: "RESIGNED" };

const noWrites = () => {
  expect(repo.insertPerson).not.toHaveBeenCalled();
  expect(employmentService.engage).not.toHaveBeenCalled();
  expect(employmentService.endEmployment).not.toHaveBeenCalled();
  expect(repo.updatePerson).not.toHaveBeenCalled();
  expect(repo.updateEmployee).not.toHaveBeenCalled();
  expect(repo.insertAssignment).not.toHaveBeenCalled();
  expect(repo.closeOpenAssignment).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  repo.listEmployees.mockResolvedValue([emp()]);
  repo.countEmployees.mockResolvedValue(1);
  repo.getEmployee.mockResolvedValue(emp());
  repo.findByNumber.mockResolvedValue(null);
  repo.listAssignments.mockResolvedValue(ASSIGNMENTS);
  repo.insertPerson.mockResolvedValue(8);
  repo.updatePerson.mockResolvedValue(undefined);
  repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: null, email: null });
  repo.getPerson.mockResolvedValue({ id: 70, campus_id: 1 });
  repo.getStaffGroup.mockResolvedValue({ id: 2, campus_id: 1, is_active: 1 });
  repo.listStaffGroups.mockResolvedValue([{ id: 2, name: "Nursing" }]);
  repo.searchFormerPersons.mockResolvedValue([]);
  employmentRepo.listTermsOfEmployment.mockResolvedValue(TERMS);
  employmentService.engage.mockResolvedValue({ employeeId: 42, employeeNo: 8008, empId: 1008 });
  profileService.createInitial.mockResolvedValue(undefined);
  hrPolicyService.getPolicy.mockResolvedValue({ joiningBackdateMaxDays: 30, joiningFutureMaxDays: 30, renewalReviewDays: 60 });
  hrMasterService.listActive.mockResolvedValue([{ id: 1, name: "A" }]);
  employmentService.endEmployment.mockResolvedValue(undefined);
  employmentCategoryService.listActiveByStages.mockResolvedValue([{ id: CATEGORY, name: "Contract", stage: "CONTRACT", term_months: 12, has_probation: 1 }]);
  repo.updateEmployee.mockResolvedValue(undefined);
  repo.insertAssignment.mockResolvedValue(91);
  repo.closeOpenAssignment.mockResolvedValue(undefined);
  repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 1, name: "Dental College", is_active: 1 });
  repo.getDepartment.mockImplementation(async (id) => ({ id: Number(id), organization_id: ORG, name: "Department", is_active: 1 }));
  repo.getDesignation.mockImplementation(async (id) => ({ id: Number(id), organization_id: ORG, name: "Designation", is_active: 1 }));
  repo.listOrganizations.mockResolvedValue([{ id: ORG, name: "Dental College" }, { id: 4, name: "Medical College" }]);
  repo.listDepartments.mockResolvedValue([{ id: DEPT, organization_id: ORG, name: "Human Resources" }, { id: 45, organization_id: 4, name: "Anatomy" }]);
  repo.listDesignations.mockResolvedValue([{ id: DESIG, organization_id: ORG, name: "Manager" }]);
  repo.searchActive.mockResolvedValue([]);
  repo.listByIds.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

authorizationCases({
  name: "employeeService.list",
  right: "HR.EMPLOYEE.VIEW",
  call: (actor) => employeeService.list(actor, {}),
  untouched: () => expect(repo.listEmployees).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
  // A list is never refused for a scoped user: the SQL itself is limited to what the scope names.
  outsideSeesNothing: () => {
    const where = repo.listEmployees.mock.calls.at(-1)[1];
    expect(where).toEqual({ sql: "(e.organization_id IN (?))", params: [9] });
    expect(repo.countEmployees.mock.calls.at(-1)[1]).toEqual(where);
  },
});

authorizationCases({
  name: "employeeService.get (employee 41 in organization 3, department 30)",
  right: "HR.EMPLOYEE.VIEW",
  call: (actor) => employeeService.get(actor, 41),
  untouched: () => expect(repo.getEmployee).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "employeeService.formOptions",
  right: "HR.EMPLOYEE.VIEW",
  call: (actor) => employeeService.formOptions(actor),
  untouched: () => expect(repo.listOrganizations).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
  // The choice lists are not secret; a scoped user still gets them, the add list is what is limited (tested below).
  outsideSeesNothing: (result) => expect(result.addOrganizations).toEqual([]),
});

authorizationCases({
  name: "employeeService.create (into organization 3, department 30)",
  right: "HR.EMPLOYEE.ADD",
  call: (actor) => employeeService.create(actor, validCreate),
  untouched: () => expect(repo.insertPerson).not.toHaveBeenCalled(),
  scoped: { allowed: { departmentIds: [DEPT] }, notAllowed: { departmentIds: [99] } },
});

authorizationCases({
  name: "employeeService.update (employee 41 in organization 3, department 30)",
  right: "HR.EMPLOYEE.EDIT",
  call: (actor) => employeeService.update(actor, 41, validUpdate),
  untouched: () => expect(repo.updateEmployee).not.toHaveBeenCalled(),
  scoped: { allowed: { departmentIds: [DEPT] }, notAllowed: { departmentIds: [99] } },
});

authorizationCases({
  name: "employeeService.changeDesignation (employee 41 in organization 3, department 30)",
  right: "HR.EMPLOYEE.EDIT",
  call: (actor) => employeeService.changeDesignation(actor, 41, { designationId: OTHER_DESIG, effectiveFrom: "2026-03-01" }),
  untouched: () => expect(repo.insertAssignment).not.toHaveBeenCalled(),
  scoped: { allowed: { departmentIds: [DEPT] }, notAllowed: { departmentIds: [99] } },
});

describe("employeeService.list", () => {
  it("needs the View right somewhere (the menu right alone is not enough)", async () => {
    await expect(employeeService.list(makeActor({ permissions: ["HR.EMPLOYEE.ACCESS"] }), {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listEmployees).not.toHaveBeenCalled();
    expect(repo.countEmployees).not.toHaveBeenCalled();
  });

  it("passes the chosen sort to the repository, and a direction other than desc means asc", async () => {
    await employeeService.list(manager, { sort: "name", dir: "desc" });
    expect(repo.listEmployees.mock.calls.at(-1)[5]).toEqual({ key: "name", dir: "desc" });
    await employeeService.list(manager, { sort: "stage", dir: "sideways" });
    expect(repo.listEmployees.mock.calls.at(-1)[5]).toEqual({ key: "stage", dir: "asc" });
  });

  it("by default lists the ACTIVE employees of the actor's campus, first page, and returns page / pageSize / total", async () => {
    repo.countEmployees.mockResolvedValue(73);
    const result = await employeeService.list(manager, {});
    const filters = { q: "", organizationId: null, departmentId: null, status: "ACTIVE", stage: null };
    expect(repo.listEmployees).toHaveBeenCalledWith(1, { sql: "1 = 1", params: [] }, filters, 1, 50, null);
    expect(repo.countEmployees).toHaveBeenCalledWith(1, { sql: "1 = 1", params: [] }, filters);
    expect(result).toEqual({ items: [emp()], total: 73, page: 1, pageSize: 50, filters, sort: null });
  });

  it("shows the last page when the asked page is past the end, so page and rows agree", async () => {
    repo.countEmployees.mockResolvedValue(73); // 2 pages of 50
    const result = await employeeService.list(manager, { page: "9" });
    expect(result.page).toBe(2);
    expect(repo.listEmployees.mock.calls.at(-1)[3]).toBe(2);
  });

  it("works without a query object at all", async () => {
    await expect(employeeService.list(manager)).resolves.toMatchObject({ page: 1, filters: { status: "ACTIVE" } });
  });

  it('"ALL" means no status filter in the query, and the page still hears "ALL"', async () => {
    const result = await employeeService.list(manager, { status: "ALL" });
    expect(repo.listEmployees.mock.calls[0][2]).toMatchObject({ status: null });
    expect(repo.countEmployees.mock.calls[0][2]).toMatchObject({ status: null });
    expect(result.filters.status).toBe("ALL");
  });

  it("passes the search, organization, department, status, stage and page to the query as data", async () => {
    repo.countEmployees.mockResolvedValue(500);
    const result = await employeeService.list(manager, { q: "  asha ", organizationId: "3", departmentId: "30", status: "LEFT", stage: "CONTRACT", page: "3" });
    const filters = { q: "asha", organizationId: 3, departmentId: 30, status: "LEFT", stage: "CONTRACT" };
    expect(repo.listEmployees).toHaveBeenCalledWith(1, expect.anything(), filters, 3, 50, null);
    expect(repo.countEmployees).toHaveBeenCalledWith(1, expect.anything(), filters);
    expect(result).toMatchObject({ page: 3, pageSize: 50, filters });
  });

  it("takes the page size from ?size= (the rows that fit the screen), clamped to 5..100", async () => {
    expect((await employeeService.list(manager, { size: "14" })).pageSize).toBe(14);
    expect(repo.listEmployees.mock.calls.at(-1)[4]).toBe(14);
    expect((await employeeService.list(manager, { size: "1" })).pageSize).toBe(5);
    expect((await employeeService.list(manager, { size: "9999" })).pageSize).toBe(100);
    expect((await employeeService.list(manager, { size: "x; DROP" })).pageSize).toBe(50);
  });

  it("an invalid filter or page is dropped rather than failing the page", async () => {
    const result = await employeeService.list(manager, { organizationId: "1 OR 1=1", departmentId: "abc", status: "x; DROP TABLE employees", stage: "BOGUS", page: "zz" });
    expect(repo.listEmployees.mock.calls[0][2]).toEqual({ q: "", organizationId: null, departmentId: null, status: "ACTIVE", stage: null });
    expect(result.page).toBe(1);
  });

  it("a scoped right limits the list in SQL (organization on the employee, department on the current assignment), not afterwards", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.EMPLOYEE.VIEW": { organizationIds: [3], departmentIds: [41] } } });
    await employeeService.list(scoped, {});
    const where = repo.listEmployees.mock.calls[0][1];
    expect(where.sql).toContain("e.organization_id IN (?)");
    expect(where.sql).toContain("a.department_id IN (?)");
    expect(where.params).toEqual([3, 41]);
    expect(repo.countEmployees.mock.calls[0][1]).toEqual(where);
  });

  it("a right held only for one's own records shows nothing (employees have no owner)", async () => {
    const own = makeActor({ permissions: [], scoped: { "HR.EMPLOYEE.VIEW": { self: true } } });
    await employeeService.list(own, {});
    expect(repo.listEmployees.mock.calls[0][1]).toEqual({ sql: "1 = 0", params: [] });
  });

  it("reading the list writes nothing to the audit trail", async () => {
    await employeeService.list(manager, {});
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("employeeService.get", () => {
  it("returns the employee with the assignment history and the terms of the employment", async () => {
    const result = await employeeService.get(manager, 41);
    expect(repo.listAssignments).toHaveBeenCalledWith(41);
    expect(employmentRepo.listTermsOfEmployment).toHaveBeenCalledWith(5);
    expect(result).toEqual({ ...emp(), assignments: ASSIGNMENTS, terms: TERMS });
  });

  it("is EMPLOYEE_NOT_FOUND (404) for a missing employee", async () => {
    repo.getEmployee.mockResolvedValue(null);
    await expect(employeeService.get(manager, 99)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    expect(repo.listAssignments).not.toHaveBeenCalled();
  });

  it("an employee of another campus is not found, even with a campus-wide right", async () => {
    repo.getEmployee.mockResolvedValue(emp({ campus_id: 2 }));
    await expect(employeeService.get(manager, 41)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    expect(repo.listAssignments).not.toHaveBeenCalled();
  });

  it("is FORBIDDEN outside the scope, and the history is not read", async () => {
    await expect(employeeService.get(scopedTo({ departmentIds: [99] }), 41)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(repo.listAssignments).not.toHaveBeenCalled();
  });

  it("a department-scoped right covers an employee whose current assignment is in that department", async () => {
    await expect(employeeService.get(scopedTo({ departmentIds: [DEPT] }), 41)).resolves.toMatchObject({ id: 41 });
  });
});

describe("employeeService.formOptions", () => {
  it("asks for the lists of the actor's campus only and returns plain numbers", async () => {
    const options = await employeeService.formOptions(manager);
    expect(repo.listOrganizations).toHaveBeenCalledWith(1);
    expect(repo.listDepartments).toHaveBeenCalledWith(1);
    expect(repo.listDesignations).toHaveBeenCalledWith(1);
    expect(options.organizations).toEqual([{ id: 3, name: "Dental College" }, { id: 4, name: "Medical College" }]);
    expect(options.addOrganizations).toEqual(options.organizations);
    expect(options.departments).toEqual([{ id: 30, name: "Human Resources", organizationId: 3 }, { id: 45, name: "Anatomy", organizationId: 4 }]);
    expect(options.designations).toEqual([{ id: 50, name: "Manager", organizationId: 3 }]);
    // term length and the probation flag are what the entry screen needs to say "in a contract / on probation" and when each ends
    expect(options.categories).toEqual([{ id: CATEGORY, name: "Contract", stage: "CONTRACT", termMonths: 12, hasProbation: true }]);
    expect(options.staffGroups).toEqual([{ id: 2, name: "Nursing" }]);
    expect(repo.listStaffGroups).toHaveBeenCalledWith(1);
  });

  it("offers only the organizations the user may add to", async () => {
    const options = await employeeService.formOptions(scopedTo({ organizationIds: [4] }));
    expect(options.addOrganizations).toEqual([{ id: 4, name: "Medical College" }]);
    expect(options.organizations).toHaveLength(2);
  });

  it("a department-scoped user is offered the organization of their department", async () => {
    const options = await employeeService.formOptions(scopedTo({ departmentIds: [DEPT] }));
    expect(options.addOrganizations).toEqual([{ id: 3, name: "Dental College" }]);
  });

  it("a user who may only view is offered no organization to add to", async () => {
    const options = await employeeService.formOptions(makeActor({ permissions: ["HR.EMPLOYEE.VIEW"] }));
    expect(options.addOrganizations).toEqual([]);
  });
});

describe("employeeService.searchFormerPersons", () => {
  it("needs the Add right for the whole campus: a scoped or view-only user is refused and nothing is read", async () => {
    await expect(employeeService.searchFormerPersons(scopedTo({ organizationIds: [ORG] }), "as")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employeeService.searchFormerPersons(makeActor({ permissions: ["HR.EMPLOYEE.VIEW"] }), "as")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.searchFormerPersons).not.toHaveBeenCalled();
  });

  it("searches the actor's campus with a trimmed, 60-character query and maps the rows", async () => {
    repo.searchFormerPersons.mockResolvedValue([{ person_id: "70", full_name: "Meera Nair", employee_no: "E1002", ended_on: "2026-05-31", last_stage: "TRAINEE" }]);
    await expect(employeeService.searchFormerPersons(manager, "  mee  ")).resolves.toEqual([{ personId: 70, name: "Meera Nair", lastEmpNo: "E1002", lastEndedOn: "2026-05-31", lastStage: "TRAINEE" }]);
    expect(repo.searchFormerPersons).toHaveBeenCalledWith(1, "mee");
    await employeeService.searchFormerPersons(manager, "x".repeat(200));
    expect(repo.searchFormerPersons.mock.calls.at(-1)[1]).toHaveLength(60);
  });
});

describe("employeeService.create — joining window and profile", () => {
  it("accepts the oldest day inside the back-date limit and refuses the day before it", async () => {
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: addDays(TODAY, -30) })).resolves.toMatchObject({ id: 42 });
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: addDays(TODAY, -31) })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Joining date cannot be back-dated more than 30 days." });
  });

  it("accepts a joining date up to the future limit and refuses one further ahead", async () => {
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: addDays(TODAY, 30) })).resolves.toMatchObject({ id: 42 });
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: addDays(TODAY, 31) })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Joining date cannot be more than 30 days ahead." });
  });

  it("uses the limits stored in the HR policy, not fixed numbers", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ joiningBackdateMaxDays: 90, joiningFutureMaxDays: 0 });
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: addDays(TODAY, -90) })).resolves.toMatchObject({ id: 42 });
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: addDays(TODAY, 1) })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("writes the profile in the same transaction, after the person and before the engagement", async () => {
    await employeeService.create(manager, validCreate);
    expect(profileService.createInitial).toHaveBeenCalledWith(TX, manager, 8, expect.objectContaining({ gradeId: 3, permanent: expect.objectContaining({ localityId: 5 }) }));
    expect(repo.insertPerson.mock.invocationCallOrder[0]).toBeLessThan(profileService.createInitial.mock.invocationCallOrder[0]);
    expect(profileService.createInitial.mock.invocationCallOrder[0]).toBeLessThan(employmentService.engage.mock.invocationCallOrder[0]);
  });

  it("a failing profile write stops the engagement (the transaction rolls everything back)", async () => {
    profileService.createInitial.mockRejectedValue(new Error("locality gone"));
    await expect(employeeService.create(manager, validCreate)).rejects.toThrow("locality gone");
    expect(employmentService.engage).not.toHaveBeenCalled();
  });

  it("refuses an add without a mobile number", async () => {
    await expect(employeeService.create(manager, { ...validCreate, mobileNo: "" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.insertPerson).not.toHaveBeenCalled();
  });
});

describe("employeeService.create", () => {
  it("writes the person, then hands the engagement (Emp ID, Emp No, term, assignment, audit) to employmentService in one transaction", async () => {
    await expect(employeeService.create(manager, validCreate)).resolves.toEqual({ id: 42, employeeNo: 8008, empId: 1008, personId: 8 });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.insertPerson).toHaveBeenCalledWith(
      expect.objectContaining({ campusId: 1, fullName: "Ravi Kumar", mobileNo: "9876543210", email: null, createdBy: manager.id }),
      TX,
    );
    expect(repo.updatePerson).not.toHaveBeenCalled();
    expect(employmentService.engage).toHaveBeenCalledTimes(1);
    expect(employmentService.engage).toHaveBeenCalledWith(TX, manager, {
      personId: 8, organizationId: ORG, categoryId: CATEGORY, staffGroupId: null, startedOn: TODAY, departmentId: DEPT, designationId: DESIG,
    });
    expect(repo.insertPerson.mock.invocationCallOrder[0]).toBeLessThan(employmentService.engage.mock.invocationCallOrder[0]);
  });

  it("the numbers come from the server: one sent by the client is ignored", async () => {
    await employeeService.create(manager, { ...validCreate, employeeNo: 99, empId: 98 });
    expect(JSON.stringify(employmentService.engage.mock.calls[0][2])).not.toMatch(/employeeNo|empId|99|98/);
  });

  it("passes the staff group, after checking it is an active one of the campus", async () => {
    await employeeService.create(manager, { ...validCreate, staffGroupId: "2" });
    expect(repo.getStaffGroup).toHaveBeenCalledWith(2);
    expect(employmentService.engage.mock.calls[0][2].staffGroupId).toBe(2);
    for (const group of [null, { id: 2, campus_id: 2, is_active: 1 }, { id: 2, campus_id: 1, is_active: 0 }]) {
      repo.getStaffGroup.mockResolvedValue(group);
      await expect(employeeService.create(manager, { ...validCreate, staffGroupId: "2" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/staff group/) });
    }
    expect(employmentService.engage).toHaveBeenCalledTimes(1);
  });

  describe("someone who worked here before", () => {
    it("reuses the person (no new person row, the details are updated) and needs a person of this campus", async () => {
      await employeeService.create(manager, { ...validCreate, previousPersonId: "70" });
      expect(repo.insertPerson).not.toHaveBeenCalled();
      expect(repo.updatePerson).toHaveBeenCalledWith(70, expect.objectContaining({ fullName: "Ravi Kumar", updatedBy: manager.id }), TX);
      expect(employmentService.engage.mock.calls[0][2].personId).toBe(70);
      for (const person of [null, { id: 70, campus_id: 2 }]) {
        repo.getPerson.mockResolvedValue(person);
        await expect(employeeService.create(manager, { ...validCreate, previousPersonId: "70" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      }
      expect(employmentService.engage).toHaveBeenCalledTimes(1);
    });

    it("is for a user who may add anywhere on the campus only", async () => {
      await expect(employeeService.create(scopedTo({ organizationIds: [ORG] }), { ...validCreate, previousPersonId: "70" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      noWrites();
    });
  });

  it("without a joining date the engagement starts today, on the campus calendar (Asia/Kolkata)", async () => {
    // 20:00 UTC on the 19th is already 01:30 on the 20th at the campus.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T20:00:00Z"));
    await employeeService.create(manager, { ...validCreate, joinedOn: "" });
    expect(employmentService.engage.mock.calls[0][2].startedOn).toBe("2026-11-20");
  });

  it("validates the input before anything else", async () => {
    await expect(employeeService.create(manager, { ...validCreate, fullName: " " })).rejects.toMatchObject({ name: "ZodError" });
    await expect(employeeService.create(manager, { ...validCreate, joinedOn: "2026-02-30" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getOrganization).not.toHaveBeenCalled();
    noWrites();
  });

  it("refuses a department outside the actor's scope before reading anything", async () => {
    const editor = scopedTo({ departmentIds: [DEPT] });
    await expect(employeeService.create(editor, { ...validCreate, departmentId: OTHER_DEPT })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.getOrganization).not.toHaveBeenCalled();
    noWrites();
  });

  it("an organization-scoped user may add to any department of that organization", async () => {
    await expect(employeeService.create(scopedTo({ organizationIds: [ORG] }), { ...validCreate, departmentId: OTHER_DEPT })).resolves.toMatchObject({ id: 42 });
  });

  it("refuses a missing organization, one of another campus, or an inactive one", async () => {
    for (const organization of [null, { id: ORG, campus_id: 2, is_active: 1 }, { id: ORG, campus_id: 1, is_active: 0 }]) {
      repo.getOrganization.mockResolvedValue(organization);
      await expect(employeeService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/organization/) });
    }
    noWrites();
  });

  it("the department must exist, be active and belong to the employee's organization", async () => {
    for (const department of [null, { id: DEPT, organization_id: 8, is_active: 1 }, { id: DEPT, organization_id: ORG, is_active: 0 }]) {
      repo.getDepartment.mockResolvedValue(department);
      await expect(employeeService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/department/) });
    }
    noWrites();
  });

  it("the designation must exist, be active and belong to the employee's organization", async () => {
    for (const designation of [null, { id: DESIG, organization_id: 8, is_active: 1 }, { id: DESIG, organization_id: ORG, is_active: 0 }]) {
      repo.getDesignation.mockResolvedValue(designation);
      await expect(employeeService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/designation/) });
    }
    noWrites();
  });

  it("a failure in the engagement is thrown out of the transaction (so the person rolls back too)", async () => {
    employmentService.engage.mockRejectedValue(new Error("connection lost"));
    await expect(employeeService.create(manager, validCreate)).rejects.toThrow("connection lost");
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("employeeService: the profile Contact token follows the mobile number and e-mail", () => {
  it("update: bumps the token inside the transaction, after the person is written, when the mobile number changes", async () => {
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9876543210" });
    expect(profileService.bumpContactToken).toHaveBeenCalledTimes(1);
    expect(profileService.bumpContactToken).toHaveBeenCalledWith(TX, 7, manager);
    expect(profileService.bumpContactToken.mock.invocationCallOrder[0]).toBeGreaterThan(repo.updatePerson.mock.invocationCallOrder[0]);
  });

  it("update: bumps the token when only the e-mail changes", async () => {
    repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "9876543210", email: null });
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9876543210", email: "asha@example.in" });
    expect(profileService.bumpContactToken).toHaveBeenCalledWith(TX, 7, manager);
  });

  it("update: does NOT bump the token when neither the mobile number nor the e-mail changes (a name change only)", async () => {
    repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "9876543210", email: "asha@example.in" });
    await employeeService.update(manager, 41, { ...validUpdate, fullName: "Asha N. Nair", mobileNo: "9876543210", email: "asha@example.in" });
    expect(repo.updatePerson).toHaveBeenCalledTimes(1);
    expect(profileService.bumpContactToken).not.toHaveBeenCalled();
    expect(auditService.record.mock.calls[0][0].newValues).not.toHaveProperty("changed");
  });

  it("update: the contact is decided on the locked row, inside the transaction, before the person is written", async () => {
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9876543210" });
    expect(repo.getPersonForUpdate).toHaveBeenCalledWith(7, TX);
    expect(repo.getPersonForUpdate.mock.invocationCallOrder[0]).toBeLessThan(repo.updatePerson.mock.invocationCallOrder[0]);
  });

  it("update: the bump compares with the LOCKED values, not the earlier read (the profile committed in between)", async () => {
    // Read before the transaction: no mobile number. By the time the lock is taken the profile has stored 9876543210.
    repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "9876543210", email: null });
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9876543210" });
    expect(profileService.bumpContactToken).not.toHaveBeenCalled();
    // ...and a different number than the locked one does bump.
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9000000000" });
    expect(profileService.bumpContactToken).toHaveBeenCalledTimes(1);
  });

  describe("with the values the edit form loaded (loadedMobileNo / loadedEmail)", () => {
    const loaded = { loadedMobileNo: "1111111111", loadedEmail: "old@example.in" };

    it("a field the user did not touch keeps the CURRENT stored value: a number saved on the profile meanwhile is not reverted", async () => {
      repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "2222222222", email: "old@example.in" });
      await employeeService.update(manager, 41, { ...validUpdate, ...loaded, mobileNo: "1111111111", email: "old@example.in", designationId: DESIG });
      expect(repo.updatePerson).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: "2222222222", email: "old@example.in" }), TX);
      expect(profileService.bumpContactToken).not.toHaveBeenCalled();
    });

    it("a field the user changed is written, and bumps the token, while the stored value is still the loaded one", async () => {
      repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "1111111111", email: "old@example.in" });
      await employeeService.update(manager, 41, { ...validUpdate, ...loaded, mobileNo: "3333333333", email: "old@example.in" });
      expect(repo.updatePerson).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: "3333333333", email: "old@example.in" }), TX);
      expect(profileService.bumpContactToken).toHaveBeenCalledWith(TX, 7, manager);
    });

    it("a field the user changed is refused (409) when the stored value is no longer the loaded one", async () => {
      repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "2222222222", email: "old@example.in" });
      await expect(employeeService.update(manager, 41, { ...validUpdate, ...loaded, mobileNo: "3333333333", email: "old@example.in" })).rejects.toMatchObject({
        status: 409,
        message: "The mobile number or e-mail was changed by someone else. Reload and try again.",
      });
      expect(repo.updatePerson).not.toHaveBeenCalled();
      expect(repo.updateEmployee).not.toHaveBeenCalled();
      expect(profileService.bumpContactToken).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it("a blank loaded value means 'nothing stored' (null)", async () => {
      await employeeService.update(manager, 41, { ...validUpdate, loadedMobileNo: "", loadedEmail: "", mobileNo: "9876543210" });
      expect(repo.updatePerson).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: "9876543210", email: null }), TX);
      expect(profileService.bumpContactToken).toHaveBeenCalledTimes(1);
    });

    it("the audit row names the changed fields, never their values", async () => {
      repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "1111111111", email: "old@example.in" });
      await employeeService.update(manager, 41, { ...validUpdate, ...loaded, mobileNo: "3333333333", email: "old@example.in" });
      const entry = auditService.record.mock.calls[0][0];
      expect(entry.newValues.changed).toEqual(["mobileNo"]);
      expect(JSON.stringify(entry)).not.toMatch(/1111111111|3333333333|old@example.in/);
    });
  });

  it("without loaded values (an older caller) the submitted value is written as before", async () => {
    repo.getPersonForUpdate.mockResolvedValue({ id: 7, mobile_no: "2222222222", email: null });
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9876543210" });
    expect(repo.updatePerson).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: "9876543210" }), TX);
  });

  it("create for a person who worked here before: bumps only when the mobile number or e-mail differs from the stored ones", async () => {
    repo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, mobile_no: "9876543210", email: null });
    await employeeService.create(manager, { ...validCreate, previousPersonId: "70" });
    expect(profileService.bumpContactToken).not.toHaveBeenCalled();
    repo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, mobile_no: "1111111111", email: null });
    await employeeService.create(manager, { ...validCreate, mobileNo: "9876543210", previousPersonId: "70" });
    expect(profileService.bumpContactToken).toHaveBeenCalledTimes(1);
    expect(profileService.bumpContactToken).toHaveBeenCalledWith(TX, 70, manager);
  });

  it("create of a brand new person does not touch any profile token", async () => {
    await employeeService.create(manager, { ...validCreate, mobileNo: "9876543210" });
    expect(profileService.bumpContactToken).not.toHaveBeenCalled();
  });
});

describe("employeeService.update", () => {
  it("updates the person and the employee and audits old and new values in the same transaction", async () => {
    await expect(employeeService.update(manager, 41, { ...validUpdate, fullName: "Asha N. Nair", mobileNo: "9876543210", email: "asha@example.in" })).resolves.toBeUndefined();
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.updatePerson).toHaveBeenCalledWith(7, expect.objectContaining({ fullName: "Asha N. Nair", mobileNo: "9876543210", email: "asha@example.in", updatedBy: manager.id }), TX);
    expect(repo.updateEmployee).toHaveBeenCalledWith(41, expect.objectContaining({ joinedOn: "2026-01-05", organizationId: ORG, staffGroupId: null, updatedBy: manager.id }), TX);
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "employees",
        entityId: 41,
        actorUserId: manager.id,
        summary: "Employee 7007 updated",
        oldValues: { fullName: "Asha Nair", employeeNo: 7007, organizationId: ORG, departmentId: DEPT, designationId: DESIG, staffGroupId: null, joinedOn: "2026-01-05", status: "ACTIVE", leftOn: null },
        newValues: { fullName: "Asha N. Nair", organizationId: ORG, departmentId: DEPT, designationId: DESIG, staffGroupId: null, joinedOn: "2026-01-05", status: "ACTIVE", leftOn: null, endReason: null, changed: ["mobileNo", "email"] },
      }),
      TX,
    );
  });

  it("an ordinary change leaves the assignment history alone and never looks a number up", async () => {
    await employeeService.update(manager, 41, { ...validUpdate, fullName: "Asha N. Nair", effectiveFrom: "2026-03-01" });
    expect(repo.closeOpenAssignment).not.toHaveBeenCalled();
    expect(repo.insertAssignment).not.toHaveBeenCalled();
    expect(repo.findByNumber).not.toHaveBeenCalled();
    expect(repo.getDepartment).not.toHaveBeenCalled();
  });

  it("never puts contact details into the audit row", async () => {
    await employeeService.update(manager, 41, { ...validUpdate, mobileNo: "9876543210", email: "asha@example.in" });
    expect(JSON.stringify(auditService.record.mock.calls[0][0])).not.toMatch(/9876543210|asha@example\.in/);
  });

  it("validates the input", async () => {
    await expect(employeeService.update(manager, 41, { ...validUpdate, fullName: "" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(employeeService.update(manager, 41, { ...validUpdate, organizationId: "" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getEmployee).not.toHaveBeenCalled();
    noWrites();
  });

  it("is EMPLOYEE_NOT_FOUND (404) for a missing employee or one of another campus", async () => {
    repo.getEmployee.mockResolvedValue(null);
    await expect(employeeService.update(manager, 99, validUpdate)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    repo.getEmployee.mockResolvedValue(emp({ campus_id: 2 }));
    await expect(employeeService.update(manager, 41, validUpdate)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    noWrites();
  });

  describe("employee number and database errors", () => {
    it("cannot be edited: a number sent with the form is dropped and the term's numbers are not written", async () => {
      await employeeService.update(manager, 41, { ...validUpdate, employeeNo: 12345 });
      expect(JSON.stringify(repo.updateEmployee.mock.calls[0][1])).not.toMatch(/12345/);
      expect(repo.findByNumber).not.toHaveBeenCalled();
    });

    it("any other database error is thrown unchanged", async () => {
      repo.updateEmployee.mockRejectedValue(Object.assign(new Error("deadlock"), { code: "ER_LOCK_DEADLOCK" }));
      await expect(employeeService.update(manager, 41, validUpdate)).rejects.toMatchObject({ code: "ER_LOCK_DEADLOCK" });
      expect(auditService.record).not.toHaveBeenCalled();
    });
  });

  describe("department / designation change", () => {
    it("needs the date it takes effect", async () => {
      await expect(employeeService.update(manager, 41, { ...validUpdate, departmentId: OTHER_DEPT })).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: expect.stringMatching(/takes effect/),
      });
      await expect(employeeService.update(manager, 41, { ...validUpdate, designationId: OTHER_DESIG })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      noWrites();
    });

    it("must take effect after the day the current assignment started", async () => {
      for (const effectiveFrom of ["2026-01-05", "2026-01-04", "2025-12-31"]) {
        await expect(employeeService.update(manager, 41, { ...validUpdate, departmentId: OTHER_DEPT, effectiveFrom })).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          message: expect.stringMatching(/after 2026-01-05/),
        });
      }
      noWrites();
    });

    it("closes the open assignment the day before and inserts the new one, in the same transaction", async () => {
      await employeeService.update(manager, 41, { ...validUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-03-01" });
      expect(repo.closeOpenAssignment).toHaveBeenCalledTimes(1);
      expect(repo.closeOpenAssignment).toHaveBeenCalledWith(41, "2026-02-28", TX); // the day before 1 March, across the month end
      expect(repo.insertAssignment).toHaveBeenCalledWith({ employeeId: 41, organizationId: ORG, departmentId: OTHER_DEPT, designationId: DESIG, effectiveFrom: "2026-03-01", createdBy: manager.id }, TX);
      expect(repo.closeOpenAssignment.mock.invocationCallOrder[0]).toBeLessThan(repo.insertAssignment.mock.invocationCallOrder[0]);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          summary: "Employee 7007 updated",
          oldValues: expect.objectContaining({ departmentId: DEPT }),
          newValues: expect.objectContaining({ departmentId: OTHER_DEPT }),
        }),
        TX,
      );
    });

    it("the day before 1 January is 31 December, and the day before 1 March of a leap year is 29 February", async () => {
      repo.getEmployee.mockResolvedValue(emp({ effective_from: "2023-06-01" }));
      await employeeService.update(manager, 41, { ...validUpdate, designationId: OTHER_DESIG, effectiveFrom: "2024-01-01" });
      expect(repo.closeOpenAssignment).toHaveBeenLastCalledWith(41, "2023-12-31", TX);
      await employeeService.update(manager, 41, { ...validUpdate, designationId: OTHER_DESIG, effectiveFrom: "2024-03-01" });
      expect(repo.closeOpenAssignment).toHaveBeenLastCalledWith(41, "2024-02-29", TX);
    });

    it("a designation change alone starts a new assignment too", async () => {
      await employeeService.update(manager, 41, { ...validUpdate, designationId: OTHER_DESIG, effectiveFrom: "2026-04-15" });
      expect(repo.closeOpenAssignment).toHaveBeenCalledWith(41, "2026-04-14", TX);
      expect(repo.insertAssignment).toHaveBeenCalledWith(expect.objectContaining({ departmentId: DEPT, designationId: OTHER_DESIG, effectiveFrom: "2026-04-15" }), TX);
    });

    it("the new department and designation are checked against the employee's own organization", async () => {
      repo.getDepartment.mockResolvedValue({ id: OTHER_DEPT, organization_id: 8, is_active: 1 });
      await expect(employeeService.update(manager, 41, { ...validUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-03-01" })).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: expect.stringMatching(/department/),
      });
      repo.getDepartment.mockResolvedValue({ id: OTHER_DEPT, organization_id: ORG, is_active: 1 });
      repo.getDesignation.mockResolvedValue({ id: OTHER_DESIG, organization_id: ORG, is_active: 0 });
      await expect(employeeService.update(manager, 41, { ...validUpdate, designationId: OTHER_DESIG, effectiveFrom: "2026-03-01" })).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: expect.stringMatching(/designation/),
      });
      noWrites();
    });

    it("nobody can move an employee into a department outside their own scope", async () => {
      const editor = scopedTo({ departmentIds: [DEPT] });
      await expect(employeeService.update(editor, 41, { ...validUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-03-01" })).rejects.toMatchObject({
        code: "FORBIDDEN",
        status: 403,
        message: "You cannot move an employee to that department.",
      });
      noWrites();
    });

    it("a user scoped to both departments, or to the organization, can make the move", async () => {
      const move = { ...validUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-03-01" };
      await expect(employeeService.update(scopedTo({ departmentIds: [DEPT, OTHER_DEPT] }), 41, move)).resolves.toBeUndefined();
      await expect(employeeService.update(scopedTo({ organizationIds: [ORG] }), 41, move)).resolves.toBeUndefined();
      expect(repo.insertAssignment).toHaveBeenCalledTimes(2);
    });

    it("a failure after the old assignment was closed is thrown out of the transaction, with no audit row", async () => {
      repo.insertAssignment.mockRejectedValue(new Error("connection lost"));
      await expect(employeeService.update(manager, 41, { ...validUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-03-01" })).rejects.toThrow("connection lost");
      expect(auditService.record).not.toHaveBeenCalled();
    });
  });

  describe("organization transfer", () => {
    const transfer = { ...validUpdate, organizationId: NEW_ORG, departmentId: NEW_ORG_DEPT, designationId: 60, effectiveFrom: "2026-03-01" };
    beforeEach(() => {
      repo.getOrganization.mockResolvedValue({ id: NEW_ORG, campus_id: 1, name: "Medical College", is_active: 1 });
      repo.getDepartment.mockImplementation(async (id) => ({ id: Number(id), organization_id: NEW_ORG, is_active: 1 }));
      repo.getDesignation.mockImplementation(async (id) => ({ id: Number(id), organization_id: NEW_ORG, is_active: 1 }));
    });

    it("keeps the same term and numbers: a new assignment in the new organization, effective on the date entered", async () => {
      await employeeService.update(manager, 41, transfer);
      expect(repo.updateEmployee).toHaveBeenCalledWith(41, expect.objectContaining({ organizationId: NEW_ORG }), TX);
      expect(repo.closeOpenAssignment).toHaveBeenCalledWith(41, "2026-02-28", TX);
      expect(repo.insertAssignment).toHaveBeenCalledWith({ employeeId: 41, organizationId: NEW_ORG, departmentId: NEW_ORG_DEPT, designationId: 60, effectiveFrom: "2026-03-01", createdBy: manager.id }, TX);
      expect(employmentService.engage).not.toHaveBeenCalled();
      expect(employmentService.endEmployment).not.toHaveBeenCalled();
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          summary: "Employee 7007 transferred to another organization",
          oldValues: expect.objectContaining({ employeeNo: 7007, organizationId: ORG }),
          newValues: expect.objectContaining({ organizationId: NEW_ORG }),
        }),
        TX,
      );
    });

    it("needs the date it takes effect and an active organization of this campus", async () => {
      await expect(employeeService.update(manager, 41, { ...transfer, effectiveFrom: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/takes effect/) });
      repo.getOrganization.mockResolvedValue({ id: NEW_ORG, campus_id: 1, is_active: 0 });
      await expect(employeeService.update(manager, 41, transfer)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/organization/) });
      noWrites();
    });

    it("needs a scope that covers the target organization", async () => {
      await expect(employeeService.update(scopedTo({ organizationIds: [ORG] }), 41, transfer)).rejects.toMatchObject({ code: "FORBIDDEN" });
      noWrites();
    });
  });

  describe("marking as left", () => {
    it("needs the leaving date (validation), and Active must not carry one", async () => {
      await expect(employeeService.update(manager, 41, { ...validUpdate, status: "LEFT", leftOn: "" })).rejects.toMatchObject({ name: "ZodError" });
      await expect(employeeService.update(manager, 41, { ...validUpdate, status: "ACTIVE", leftOn: "2026-06-30" })).rejects.toMatchObject({ name: "ZodError" });
      noWrites();
    });

    it("needs an end reason", async () => {
      await expect(employeeService.update(manager, 41, { ...leftUpdate, endReason: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/why/) });
      noWrites();
    });

    it("ends the employment through employmentService (date and reason), adds no new assignment, and the audit summary says so", async () => {
      await employeeService.update(manager, 41, leftUpdate);
      expect(employmentService.endEmployment).toHaveBeenCalledTimes(1);
      expect(employmentService.endEmployment).toHaveBeenCalledWith(TX, manager, { employeeId: 41, leftOn: "2026-06-30", reason: "RESIGNED" });
      expect(repo.insertAssignment).not.toHaveBeenCalled();
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: "UPDATE",
          summary: "Employee 7007 marked as left",
          oldValues: expect.objectContaining({ status: "ACTIVE", leftOn: null }),
          newValues: expect.objectContaining({ status: "LEFT", leftOn: "2026-06-30", endReason: "RESIGNED" }),
        }),
        TX,
      );
    });

    it("the leaving date cannot be before the current assignment started", async () => {
      await expect(employeeService.update(manager, 41, { ...leftUpdate, joinedOn: "", leftOn: "2026-01-04" })).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: expect.stringMatching(/2026-01-05/),
      });
      noWrites();
    });

    it("the leaving date cannot be before the term started", async () => {
      repo.getEmployee.mockResolvedValue(emp({ effective_from: "2025-12-01", term_start: "2026-01-05" }));
      await expect(employeeService.update(manager, 41, { ...leftUpdate, joinedOn: "", leftOn: "2026-01-04" })).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: expect.stringMatching(/term started/),
      });
      noWrites();
    });

    it("leaving on the very day the assignment started is allowed", async () => {
      await expect(employeeService.update(manager, 41, { ...leftUpdate, leftOn: "2026-01-05" })).resolves.toBeUndefined();
      expect(employmentService.endEmployment).toHaveBeenCalledWith(TX, manager, expect.objectContaining({ leftOn: "2026-01-05" }));
    });

    describe("together with a department / designation change in the same save", () => {
      const BEFORE_CHANGE = "The leaving date cannot be before the date the new department or designation takes effect.";
      const moveAndLeave = (leftOn, patch = {}) => ({ ...leftUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-03-01", leftOn, ...patch });

      it("the leaving date cannot be before the day the change takes effect (the new assignment would end before it starts)", async () => {
        for (const leftOn of ["2026-02-28", "2026-02-01", "2026-01-06"]) {
          await expect(employeeService.update(manager, 41, moveAndLeave(leftOn))).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400, message: BEFORE_CHANGE });
        }
        noWrites();
      });

      it("the same rule holds when only the designation changes", async () => {
        await expect(employeeService.update(manager, 41, moveAndLeave("2026-02-28", { departmentId: DEPT, designationId: OTHER_DESIG }))).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          message: BEFORE_CHANGE,
        });
        noWrites();
      });

      it("leaving on the day the change takes effect, or later, is allowed: the old assignment is closed the day before, the employment ends on the leaving day", async () => {
        await expect(employeeService.update(manager, 41, moveAndLeave("2026-03-01"))).resolves.toBeUndefined();
        expect(repo.closeOpenAssignment.mock.calls).toEqual([[41, "2026-02-28", TX]]);
        expect(employmentService.endEmployment).toHaveBeenLastCalledWith(TX, manager, { employeeId: 41, leftOn: "2026-03-01", reason: "RESIGNED" });
        expect(repo.insertAssignment).toHaveBeenCalledWith({ employeeId: 41, organizationId: ORG, departmentId: OTHER_DEPT, designationId: DESIG, effectiveFrom: "2026-03-01", createdBy: manager.id }, TX);
        // First close the old one, then open the new one, then end the employment (which closes that one on the leaving day).
        const [closeOld] = repo.closeOpenAssignment.mock.invocationCallOrder;
        const [insertNew] = repo.insertAssignment.mock.invocationCallOrder;
        const [end] = employmentService.endEmployment.mock.invocationCallOrder;
        expect(closeOld).toBeLessThan(insertNew);
        expect(insertNew).toBeLessThan(end);
        expect(auditService.record).toHaveBeenCalledWith(
          expect.objectContaining({ summary: "Employee 7007 marked as left", newValues: expect.objectContaining({ departmentId: OTHER_DEPT, status: "LEFT", leftOn: "2026-03-01" }) }),
          TX,
        );

        await expect(employeeService.update(manager, 41, moveAndLeave("2026-06-30"))).resolves.toBeUndefined();
        expect(employmentService.endEmployment).toHaveBeenLastCalledWith(TX, manager, expect.objectContaining({ leftOn: "2026-06-30" }));
      });

      it("a leaving date before the change is still refused when the change date itself is the problem: the change date is reported first", async () => {
        // The change must take effect after the current assignment started (2026-01-05); that message comes before the leaving-date one.
        await expect(employeeService.update(manager, 41, moveAndLeave("2026-01-05", { effectiveFrom: "2026-01-05" }))).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          message: expect.stringMatching(/after 2026-01-05/),
        });
        noWrites();
      });

      it("the rule does not apply without a placement change: an effective date typed by mistake is ignored", async () => {
        await expect(employeeService.update(manager, 41, { ...leftUpdate, effectiveFrom: "2026-09-01", leftOn: "2026-06-30" })).resolves.toBeUndefined();
        expect(repo.closeOpenAssignment).not.toHaveBeenCalled();
        expect(employmentService.endEmployment).toHaveBeenCalledWith(TX, manager, expect.objectContaining({ leftOn: "2026-06-30" }));
        expect(repo.insertAssignment).not.toHaveBeenCalled();
      });
    });
  });

  describe("an employee who has left", () => {
    beforeEach(() => repo.getEmployee.mockResolvedValue(gone()));

    it("can still have the name corrected: no assignment is touched, the employment is not ended again and the summary is an ordinary update", async () => {
      await employeeService.update(manager, 41, { ...leftUpdate, fullName: "Asha N. Nair" });
      expect(repo.updatePerson).toHaveBeenCalledWith(7, expect.objectContaining({ fullName: "Asha N. Nair" }), TX);
      expect(repo.closeOpenAssignment).not.toHaveBeenCalled();
      expect(repo.insertAssignment).not.toHaveBeenCalled();
      expect(employmentService.endEmployment).not.toHaveBeenCalled();
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Employee 7007 updated" }), TX);
    });

    it("cannot change organization, department or designation while still Left", async () => {
      await expect(employeeService.update(manager, 41, { ...leftUpdate, departmentId: OTHER_DEPT, effectiveFrom: "2026-08-01" })).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: expect.stringMatching(/current term/),
      });
      await expect(employeeService.update(manager, 41, { ...leftUpdate, designationId: OTHER_DESIG, effectiveFrom: "2026-08-01" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      noWrites();
    });

    it("cannot be switched back to Active, with or without a date (add the person again as someone who worked here before)", async () => {
      for (const effectiveFrom of ["", "2026-07-15"]) {
        await expect(employeeService.update(manager, 41, { ...validUpdate, effectiveFrom })).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          message: expect.stringMatching(/cannot be switched back on/),
        });
      }
      noWrites();
    });
  });

  it("refuses to close a term by hand (that is the Renewals page)", async () => {
    await expect(employeeService.update(manager, 41, { ...validUpdate, status: "CLOSED" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/Renewals/) });
    noWrites();
  });
});

describe("employeeService.designationChoices", () => {
  it("needs the Edit right, and touches nothing without it", async () => {
    await expect(employeeService.designationChoices(makeActor({ permissions: ["HR.EMPLOYEE.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listDesignations).not.toHaveBeenCalled();
  });

  it("lists the active designations of the campus with their organization (a scoped editor gets the same names)", async () => {
    repo.listDesignations.mockResolvedValueOnce([{ id: 50, organization_id: ORG, name: "Manager" }, { id: 51, organization_id: ORG, name: "Senior Manager" }]);
    const choices = await employeeService.designationChoices(scopedTo({ departmentIds: [DEPT] }));
    expect(choices).toEqual([{ id: 50, name: "Manager", organizationId: ORG }, { id: 51, name: "Senior Manager", organizationId: ORG }]);
    expect(repo.listDesignations).toHaveBeenCalledWith(1);
  });
});

describe("employeeService.changeDesignation", () => {
  const change = { designationId: OTHER_DESIG, effectiveFrom: "2026-03-01" };
  const noChange = () => {
    expect(repo.closeOpenAssignment).not.toHaveBeenCalled();
    expect(repo.insertAssignment).not.toHaveBeenCalled();
    expect(repo.updateEmployee).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  };

  it("closes the open assignment the day before and starts the new one, keeping organization and department, in one transaction", async () => {
    await expect(employeeService.changeDesignation(manager, 41, change)).resolves.toBeUndefined();
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.closeOpenAssignment).toHaveBeenCalledWith(41, "2026-02-28", TX);
    expect(repo.insertAssignment).toHaveBeenCalledWith({ employeeId: 41, organizationId: ORG, departmentId: DEPT, designationId: OTHER_DESIG, effectiveFrom: "2026-03-01", createdBy: manager.id }, TX);
    expect(repo.closeOpenAssignment.mock.invocationCallOrder[0]).toBeLessThan(repo.insertAssignment.mock.invocationCallOrder[0]);
    expect(repo.updateEmployee).not.toHaveBeenCalled(); // the term, its numbers and the organization are untouched
    expect(employmentService.engage).not.toHaveBeenCalled();
  });

  it("audits old and new designation in the same transaction", async () => {
    await employeeService.changeDesignation(manager, 41, change);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "employees",
        entityId: 41,
        actorUserId: manager.id,
        summary: "Employee 7007 designation changed",
        oldValues: { designationId: DESIG },
        newValues: { designationId: OTHER_DESIG, effectiveFrom: "2026-03-01" },
      }),
      TX,
    );
  });

  it("validates the input before reading anything", async () => {
    await expect(employeeService.changeDesignation(manager, 41, { designationId: "", effectiveFrom: "2026-03-01" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(employeeService.changeDesignation(manager, 41, { designationId: OTHER_DESIG, effectiveFrom: "" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(employeeService.changeDesignation(manager, 41, { designationId: OTHER_DESIG, effectiveFrom: "2026-02-30" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getEmployee).not.toHaveBeenCalled();
    noChange();
  });

  it("is EMPLOYEE_NOT_FOUND (404) for a missing employee or one of another campus", async () => {
    repo.getEmployee.mockResolvedValueOnce(null);
    await expect(employeeService.changeDesignation(manager, 99, change)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    repo.getEmployee.mockResolvedValueOnce(emp({ campus_id: 2 }));
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    noChange();
  });

  it("refuses the same designation as the current one", async () => {
    await expect(employeeService.changeDesignation(manager, 41, { ...change, designationId: DESIG })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/different/) });
    noChange();
  });

  it("refuses an employee who has left", async () => {
    repo.getEmployee.mockResolvedValueOnce(gone());
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/current term/) });
    noChange();
  });

  it("must take effect after the day the current assignment started", async () => {
    for (const effectiveFrom of ["2026-01-05", "2026-01-04", "2025-12-31"]) {
      await expect(employeeService.changeDesignation(manager, 41, { ...change, effectiveFrom })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/after 2026-01-05/) });
    }
    noChange();
  });

  it("the new designation must be active and belong to the employee's own organization", async () => {
    repo.getDesignation.mockResolvedValueOnce({ id: OTHER_DESIG, organization_id: 8, name: "Elsewhere", is_active: 1 });
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/designation/) });
    repo.getDesignation.mockResolvedValueOnce({ id: OTHER_DESIG, organization_id: ORG, name: "Retired", is_active: 0 });
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/designation/) });
    noChange();
  });

  it("is a conflict when the term was closed or the assignment changed since it was read", async () => {
    employmentRepo.getTermForUpdate.mockResolvedValueOnce({ status: "CLOSED" });
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "CONFLICT" });
    employmentRepo.getOpenAssignment.mockResolvedValueOnce({ organization_id: ORG, department_id: DEPT, designation_id: OTHER_DESIG });
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "CONFLICT" });
    employmentRepo.getOpenAssignment.mockResolvedValueOnce({ organization_id: ORG, department_id: OTHER_DEPT, designation_id: DESIG });
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toMatchObject({ code: "CONFLICT" });
    noChange();
  });

  it("a failure after the old assignment was closed is thrown out of the transaction, with no audit row", async () => {
    repo.insertAssignment.mockRejectedValueOnce(new Error("connection lost"));
    await expect(employeeService.changeDesignation(manager, 41, change)).rejects.toThrow("connection lost");
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("employeeService.searchForPicker", () => {
  it("searches the active employees of the actor's campus and maps the rows", async () => {
    repo.searchActive.mockResolvedValue([
      { id: "41", employee_no: "EMP0007", full_name: "Asha Nair", department_name: "Human Resources" },
      { id: 42, employee_no: "EMP0008", full_name: "Ravi Kumar", department_name: null },
      { id: 43, employee_no: "EMP0009", full_name: "Binu Das" },
    ]);
    await expect(employeeService.searchForPicker(manager, "  as  ")).resolves.toEqual([
      { id: 41, employeeNo: "EMP0007", name: "Asha Nair", department: "Human Resources" },
      { id: 42, employeeNo: "EMP0008", name: "Ravi Kumar", department: null },
      { id: 43, employeeNo: "EMP0009", name: "Binu Das", department: null },
    ]);
    expect(repo.searchActive).toHaveBeenCalledWith(1, "as");
  });

  it("an empty or missing search is an empty string, and a long one is cut to 60 characters", async () => {
    await employeeService.searchForPicker(manager, undefined);
    expect(repo.searchActive).toHaveBeenLastCalledWith(1, "");
    await employeeService.searchForPicker(manager, null);
    expect(repo.searchActive).toHaveBeenLastCalledWith(1, "");
    await employeeService.searchForPicker(manager, "x".repeat(200));
    expect(repo.searchActive.mock.calls.at(-1)[1]).toHaveLength(60);
  });
});

// For other modules (rule 2): the display details of employees they already reference. The calling module has
// authorized its own user; this function only limits the lookup to the actor's campus.
describe("employeeService.describe", () => {
  const ROWS = [
    { id: "41", employee_no: "EMP0007", status: "ACTIVE", full_name: "Asha Nair", department_name: "Human Resources" },
    { id: 42, employee_no: "EMP0008", status: "LEFT", full_name: "Ravi Kumar", department_name: null },
    { id: 43, employee_no: "EMP0009", status: "ACTIVE", full_name: "Binu Das" },
  ];

  it("returns a Map keyed by the numeric id, with number, name, department and whether the person is still active", async () => {
    repo.listByIds.mockResolvedValue(ROWS);
    const people = await employeeService.describe(manager, [41, 42, 43]);
    expect(repo.listByIds).toHaveBeenCalledWith(1, [41, 42, 43]);
    expect(people).toBeInstanceOf(Map);
    expect([...people.keys()]).toEqual([41, 42, 43]);
    expect(people.get(41)).toEqual({ id: 41, employeeNo: "EMP0007", name: "Asha Nair", department: "Human Resources", active: true });
    // Someone who has left is still described (a record keeps naming them), marked inactive and without a department.
    expect(people.get(42)).toEqual({ id: 42, employeeNo: "EMP0008", name: "Ravi Kumar", department: null, active: false });
    expect(people.get(43)).toEqual({ id: 43, employeeNo: "EMP0009", name: "Binu Das", department: null, active: true });
  });

  it("asks for each id once, as a number, and drops what is not a positive whole number", async () => {
    await employeeService.describe(manager, ["41", 41, 42, "42", 0, -3, 1.5, "abc", null, undefined, ""]);
    expect(repo.listByIds).toHaveBeenCalledTimes(1);
    expect(repo.listByIds).toHaveBeenCalledWith(1, [41, 42]);
  });

  it("looks only in the actor's active campus, so an employee of another campus is simply not in the answer", async () => {
    const elsewhere = makeActor({ campusId: 2 });
    const people = await employeeService.describe(elsewhere, [41]);
    expect(repo.listByIds).toHaveBeenCalledWith(2, [41]);
    expect(people.size).toBe(0);
    expect(people.get(41)).toBeUndefined();
  });

  it("an empty list gives an empty Map", async () => {
    const people = await employeeService.describe(manager, []);
    expect(people).toBeInstanceOf(Map);
    expect(people.size).toBe(0);
    expect(repo.listByIds).toHaveBeenCalledWith(1, []);
  });

  it("returns display details only: no contact details, dates or organization", async () => {
    repo.listByIds.mockResolvedValue([{ ...ROWS[0], mobile_no: "9876543210", email: "asha@example.in", joined_on: "2026-01-05", organization_id: 3, person_id: 7 }]);
    const people = await employeeService.describe(manager, [41]);
    expect(Object.keys(people.get(41)).sort()).toEqual(["active", "department", "employeeNo", "id", "name"]);
    expect(JSON.stringify([...people.values()])).not.toMatch(/9876543210|asha@example\.in/);
  });

  it("reads nothing else and writes nothing", async () => {
    await employeeService.describe(manager, [41]);
    expect(repo.getEmployee).not.toHaveBeenCalled();
    expect(repo.listEmployees).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
  });
});
