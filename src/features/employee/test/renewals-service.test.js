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
vi.mock("@/features/employee/services/scheduledTermService", () => ({ scheduledTermService: { listForTerms: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/profile/services/profileService", () => ({ profileService: { bumpContactToken: vi.fn() } }));
vi.mock("@/features/employment-category/services/employmentCategoryService", () => ({ employmentCategoryService: { listActiveByStages: vi.fn() } }));
vi.mock("@/features/employee/services/employmentService", () => ({ employmentService: { issueNextTerm: vi.fn(), engage: vi.fn(), endEmployment: vi.fn() } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ listTermsOfEmployment: vi.fn() }));
vi.mock("@/features/employee/repositories/employeeRepository", () => ({
  listRenewals: vi.fn(),
  countRenewals: vi.fn(),
  listProbationsDue: vi.fn(),
  countProbationsDue: vi.fn(),
  getEmployee: vi.fn(),
  searchFormerPersons: vi.fn(),
}));

const repo = await import("@/features/employee/repositories/employeeRepository");
const { scheduledTermService } = await import("@/features/employee/services/scheduledTermService");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");
const { employmentCategoryService } = await import("@/features/employment-category/services/employmentCategoryService");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { withTransaction } = await import("@/lib/db/transaction");
const { employeeService } = await import("@/features/employee/services/employeeService");

const ORG = 3;
const DEPT = 30;
const POLICY = { reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 };
const term = (patch = {}) => ({ id: 40, campus_id: 1, organization_id: ORG, department_id: DEPT, full_name: "Asha", employee_no: 310, emp_id: 7, stage: "CONTRACT", status: "ACTIVE", term_end: "2026-12-01", ...patch });
const valid = { action: "RENEW", categoryId: 3, termStart: "2026-12-02" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-02T06:00:00Z")); // 2 Oct 2026 at the campus
  hrPolicyService.getPolicy.mockResolvedValue(POLICY);
  repo.listRenewals.mockResolvedValue([term()]);
  repo.countRenewals.mockResolvedValue(1);
  repo.listProbationsDue.mockResolvedValue([{ id: 40, employee_no: 310, full_name: "Asha", probation_started_on: "2026-06-01", probation_ends_on: "2026-10-12", extension_days: 0 }]);
  repo.countProbationsDue.mockResolvedValue(1);
  scheduledTermService.listForTerms.mockResolvedValue(new Map());
  repo.getEmployee.mockResolvedValue(term());
  repo.searchFormerPersons.mockResolvedValue([]);
  employmentCategoryService.listActiveByStages.mockResolvedValue([{ id: 3, name: "Contract", stage: "CONTRACT" }]);
  employmentService.issueNextTerm.mockResolvedValue({ employeeId: 41, employeeNo: 501 });
});

afterEach(() => vi.useRealTimers());

authorizationCases({
  name: "employeeService.listRenewals",
  right: "HR.RENEWAL.VIEW",
  call: (actor) => employeeService.listRenewals(actor, {}),
  untouched: () => expect(repo.listRenewals).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
  // A list is never refused for a scoped user: the SQL itself is limited to what the scope names.
  outsideSeesNothing: () => {
    const where = repo.listRenewals.mock.calls.at(-1)[1];
    expect(where).toEqual({ sql: "(e.organization_id IN (?))", params: [9] });
    expect(repo.countRenewals.mock.calls.at(-1)[1]).toEqual(where);
  },
});

authorizationCases({
  name: "employeeService.listProbationsDue",
  right: "HR.PROBATION.VIEW",
  call: (actor) => employeeService.listProbationsDue(actor, {}),
  untouched: () => expect(repo.listProbationsDue).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
  outsideSeesNothing: () => {
    const where = repo.listProbationsDue.mock.calls.at(-1)[1];
    expect(where).toEqual({ sql: "(e.organization_id IN (?))", params: [9] });
    expect(repo.countProbationsDue.mock.calls.at(-1)[1]).toEqual(where);
  },
});

describe("search and filters of the due lists", () => {
  const actor = () => makeActor({ id: 5, permissions: ["HR.PROBATION.VIEW", "HR.RENEWAL.VIEW"] });

  it("passes a validated search, organization, department, stage and overdue filter to the renewals query", async () => {
    const result = await employeeService.listRenewals(actor(), { q: "  asha  ", organizationId: "3", departmentId: "30", stage: "CONTRACT", due: "OVERDUE" });
    const filters = repo.listRenewals.mock.calls.at(-1)[5];
    expect(filters).toMatchObject({ q: "asha", organizationId: 3, departmentId: 30, stage: "CONTRACT", due: "OVERDUE", overdueBefore: "2026-10-02" });
    expect(repo.countRenewals.mock.calls.at(-1)[3]).toEqual(filters); // the count uses the same filters as the rows
    expect(result.filters).toMatchObject({ q: "asha", stage: "CONTRACT", due: "OVERDUE" });
  });

  it("drops what it does not understand instead of failing", async () => {
    await employeeService.listRenewals(actor(), { q: "x".repeat(200), organizationId: "3; DROP TABLE", stage: "NOPE", due: "later" });
    const filters = repo.listRenewals.mock.calls.at(-1)[5];
    expect(filters.q).toHaveLength(60);
    expect(filters).toMatchObject({ organizationId: null, stage: null, due: "ALL", overdueBefore: null });
  });

  it("the probation list takes search, organization, department and overdue, but no stage", async () => {
    await employeeService.listProbationsDue(actor(), { q: "310", departmentId: "30", stage: "CONTRACT", due: "OVERDUE" });
    const filters = repo.listProbationsDue.mock.calls.at(-1)[5];
    expect(filters).toMatchObject({ q: "310", departmentId: 30, stage: null, overdueBefore: "2026-10-02" });
    expect(repo.countProbationsDue.mock.calls.at(-1)[3]).toEqual(filters);
  });
});

describe("employeeService.listProbationsDue", () => {
  it("asks for probations ending within the review days and counts the days left (negative = overdue)", async () => {
    const actor = makeActor({ id: 5, permissions: ["HR.PROBATION.VIEW"] });
    const result = await employeeService.listProbationsDue(actor, {});
    expect(repo.listProbationsDue.mock.calls[0][2]).toBe("2026-12-01"); // today 2026-10-02 + 60 review days
    expect(result.items[0].daysLeft).toBe(10); // 2026-10-02 -> 2026-10-12
    expect(result.reviewDays).toBe(60);
  });
});

authorizationCases({
  name: "employeeService.issueNextTerm (term in organization 3, department 30)",
  right: "HR.RENEWAL.EDIT",
  call: (actor) => employeeService.issueNextTerm(actor, 40, valid),
  untouched: () => expect(employmentService.issueNextTerm).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "employeeService.renewalCategories",
  right: "HR.RENEWAL.VIEW",
  call: (actor) => employeeService.renewalCategories(actor),
  untouched: () => expect(employmentCategoryService.listActiveByStages).not.toHaveBeenCalled(),
  // The category names are not secret: a user whose renewal right covers only part of the campus still needs them to fill the dialog.
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
  outsideSeesNothing: (result) => expect(Array.isArray(result)).toBe(true),
});

const manager = makeActor({ permissions: ["HR.RENEWAL.VIEW", "HR.RENEWAL.EDIT", "HR.EMPLOYEE.ADD"] });

describe("employeeService.listRenewals", () => {
  it("looks 60 days ahead of today at the campus and adds days left and the possible next steps", async () => {
    const result = await employeeService.listRenewals(manager, {});
    expect(repo.listRenewals).toHaveBeenCalledWith(1, expect.anything(), "2026-12-01", expect.anything(), expect.anything(), expect.objectContaining({ q: "", due: "ALL" }));
    expect(result.reviewDays).toBe(60);
    expect(result.items[0]).toMatchObject({ daysLeft: 60, nextOptions: { renew: "CONTRACT", convert: "PERMANENT" } });
  });

  it("shows a term that is already over with negative days left, and no action for a trainee", async () => {
    repo.listRenewals.mockResolvedValue([term({ term_end: "2026-09-20", stage: "TRAINEE" })]);
    const result = await employeeService.listRenewals(manager, {});
    expect(result.items[0].daysLeft).toBe(-12);
    expect(result.items[0].nextOptions).toEqual({ renew: null, convert: null, close: false });
  });

  it("attaches the scheduled approval of each term, or null", async () => {
    const pending = { id: 5, action: "RENEW", termStart: "2026-12-02", status: "PENDING", reason: null, approvedByName: "Hema" };
    repo.listRenewals.mockResolvedValue([term({ id: 40 }), term({ id: 41 })]);
    scheduledTermService.listForTerms.mockResolvedValue(new Map([[40, pending]]));
    const result = await employeeService.listRenewals(manager, {});
    expect(scheduledTermService.listForTerms).toHaveBeenCalledWith(manager, [40, 41]);
    expect(result.items[0].scheduled).toEqual(pending);
    expect(result.items[1].scheduled).toBeNull();
  });

  it("follows the policy setting for the window", async () => {
    hrPolicyService.getPolicy.mockResolvedValue({ ...POLICY, renewalReviewDays: 30 });
    await employeeService.listRenewals(manager, {});
    expect(repo.listRenewals).toHaveBeenCalledWith(1, expect.anything(), "2026-11-01", expect.anything(), expect.anything(), expect.anything());
  });
});

describe("employeeService.issueNextTerm", () => {
  it("runs the next-term rules in one transaction for the term the user may see", async () => {
    await expect(employeeService.issueNextTerm(manager, 40, valid)).resolves.toEqual({ employeeId: 41, employeeNo: 501 });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(employmentService.issueNextTerm).toHaveBeenCalledWith(TX, manager, { employeeId: 40, action: "RENEW", categoryId: 3, termStart: "2026-12-02" });
  });

  it("refuses an invalid action, category or date before anything else", async () => {
    for (const bad of [{ ...valid, action: "EXTEND" }, { ...valid, categoryId: 0 }, { ...valid, termStart: "2026-13-40" }, { ...valid, termStart: "" }, {}]) {
      await expect(employeeService.issueNextTerm(manager, 40, bad), JSON.stringify(bad)).rejects.toBeTruthy();
    }
    expect(employmentService.issueNextTerm).not.toHaveBeenCalled();
  });

  it("treats a missing employee or one of another campus as not found", async () => {
    repo.getEmployee.mockResolvedValue(null);
    await expect(employeeService.issueNextTerm(manager, 40, valid)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    repo.getEmployee.mockResolvedValue(term({ campus_id: 2 }));
    await expect(employeeService.issueNextTerm(manager, 40, valid)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
  });

  it("passes on a conflict from the rules (someone else changed the term first)", async () => {
    employmentService.issueNextTerm.mockRejectedValue(Object.assign(new Error("This term was already changed."), { status: 409 }));
    await expect(employeeService.issueNextTerm(manager, 40, valid)).rejects.toMatchObject({ status: 409 });
  });
});

describe("employeeService.renewalCategories", () => {
  it("offers only the stages a next term can have", async () => {
    await employeeService.renewalCategories(manager);
    expect(employmentCategoryService.listActiveByStages).toHaveBeenCalledWith(manager, ["CONTRACT", "PERMANENT", "POST_RETIREMENT"]);
  });
});

describe("employeeService.searchFormerPersons", () => {
  it("needs the Add right for the whole campus, never for part of it", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.EMPLOYEE.ADD": { organizationIds: [ORG] } } });
    await expect(employeeService.searchFormerPersons(scoped, "asha")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.searchFormerPersons).not.toHaveBeenCalled();
    const nobody = makeActor({ permissions: ["DASHBOARD.VIEW"] });
    await expect(employeeService.searchFormerPersons(nobody, "asha")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("limits the search text and returns the facts the add form shows", async () => {
    repo.searchFormerPersons.mockResolvedValue([{ person_id: 9, full_name: "Asha", employee_no: "E88", ended_on: "2026-05-31", last_stage: "TRAINEE" }]);
    await expect(employeeService.searchFormerPersons(manager, "x".repeat(200))).resolves.toEqual([{ personId: 9, name: "Asha", lastEmpNo: "E88", lastEndedOn: "2026-05-31", lastStage: "TRAINEE" }]);
    expect(repo.searchFormerPersons).toHaveBeenCalledWith(1, "x".repeat(60));
  });
});

describe("employeeService.renewalRequestPayload (what a renewal request carries)", () => {
  const sender = makeActor({ id: 6, permissions: ["HR.RENEWAL.EDIT"] });

  it("renew: the category (with its name), the start of the next term and when this term ends", async () => {
    const payload = await employeeService.renewalRequestPayload(sender, 40, { action: "RENEW", categoryId: 3, termStart: "2026-12-02" });
    expect(payload).toEqual({ action: "RENEW", stage: "CONTRACT", termEnd: "2026-12-01", categoryId: 3, categoryName: "Contract", termStart: "2026-12-02" });
  });

  it("convert to permanent is allowed for a contract, and not for a post-retirement contract", async () => {
    await expect(employeeService.renewalRequestPayload(sender, 40, { action: "CONVERT", categoryId: 4, termStart: "2026-12-02" })).resolves.toMatchObject({ action: "CONVERT" });
    repo.getEmployee.mockResolvedValue(term({ stage: "POST_RETIREMENT" }));
    await expect(employeeService.renewalRequestPayload(sender, 40, { action: "CONVERT", categoryId: 4, termStart: "2026-12-02" })).rejects.toThrow(/cannot be converted/);
  });

  it("close: no category and no start, the employment ends on the term's end day", async () => {
    const payload = await employeeService.renewalRequestPayload(sender, 40, { action: "CLOSE" });
    expect(payload).toEqual({ action: "CLOSE", stage: "CONTRACT", termEnd: "2026-12-01", leftOn: "2026-12-01" });
  });

  it("refuses to renew, convert or close a term that cannot be (trainee, permanent) or that is no longer the current one", async () => {
    repo.getEmployee.mockResolvedValue(term({ stage: "TRAINEE" }));
    await expect(employeeService.renewalRequestPayload(sender, 40, { action: "CLOSE" })).rejects.toThrow(/no contract to close/);
    await expect(employeeService.renewalRequestPayload(sender, 40, { action: "RENEW", categoryId: 3, termStart: "2026-12-02" })).rejects.toThrow(/cannot be renewed/);
    repo.getEmployee.mockResolvedValue(term({ status: "CLOSED" }));
    await expect(employeeService.renewalRequestPayload(sender, 40, { action: "CLOSE" })).rejects.toThrow(/current term/);
  });

  it("needs the renewal Edit right in the employee's scope", async () => {
    await expect(employeeService.renewalRequestPayload(makeActor({ permissions: ["HR.RENEWAL.VIEW"] }), 40, { action: "CLOSE" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const scoped = makeActor({ permissions: [], scoped: { "HR.RENEWAL.EDIT": { organizationIds: [9], departmentIds: [], self: false } } });
    await expect(employeeService.renewalRequestPayload(scoped, 40, { action: "CLOSE" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("employeeService.closeContract", () => {
  const sender = makeActor({ id: 6, permissions: ["HR.RENEWAL.EDIT"] });

  it("ends the employment on the term's end day, reason: contract completed, in one transaction", async () => {
    await employeeService.closeContract(sender, 40);
    expect(employmentService.endEmployment).toHaveBeenCalledWith(TX, sender, { employeeId: 40, leftOn: "2026-12-01", reason: "COMPLETED" });
    expect(withTransaction).toHaveBeenCalled();
  });

  it("refuses a term that has no contract to close, and a term that is not current, and ends nothing", async () => {
    repo.getEmployee.mockResolvedValue(term({ stage: "PERMANENT", term_end: null }));
    await expect(employeeService.closeContract(sender, 40)).rejects.toThrow(/no contract to close/);
    repo.getEmployee.mockResolvedValue(term({ status: "LEFT" }));
    await expect(employeeService.closeContract(sender, 40)).rejects.toThrow(/current term/);
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
  });

  it("needs the renewal Edit right", async () => {
    await expect(employeeService.closeContract(makeActor({ permissions: ["HR.RENEWAL.VIEW"] }), 40)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(employmentService.endEmployment).not.toHaveBeenCalled();
  });
});
