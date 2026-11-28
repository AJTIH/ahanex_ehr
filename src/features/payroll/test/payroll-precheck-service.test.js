import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { HOUSEKEEPING, ICU, NURSING, ORG, fakeListScopedDepartments } from "./department-tree.js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/features/payroll/repositories/payrollPeriodRepository", () => ({ findDepartment: vi.fn() }));
vi.mock("@/features/payroll/repositories/payrollPrecheckRepository", () => ({
  countPendingRegularizations: vi.fn(),
  countPendingOneHour: vi.fn(),
  countPendingLeave: vi.fn(),
  countUnpublishedRoster: vi.fn(),
  countWithoutWageLines: vi.fn(),
  countOtherLockedMonths: vi.fn(),
}));
// The department tree of a department scope (payroll's own read), answered by a small fake tree (department-tree.js).
// Payroll reads departments through its own repository (inactive departments included); Team attendance's repository is still stubbed for teamAttendanceCore's import.
vi.mock("@/features/payroll/repositories/payrollDepartmentRepository", () => ({ listScopedDepartments: vi.fn() }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({}));
// teamAttendanceCore (the real arrange() and subtreeIds() are used) imports the month reader; the department tree needs none of it.
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({}));

const periodRepo = await import("@/features/payroll/repositories/payrollPeriodRepository");
const repo = await import("@/features/payroll/repositories/payrollPrecheckRepository");
const deptRepo = await import("@/features/payroll/repositories/payrollDepartmentRepository");
const { payrollPrecheckService } = await import("@/features/payroll/services/payrollPrecheckService");

const DEPT = ICU; // a child department of Nursing, in ORG
const CONN = { tag: "conn" };
const viewer = makeActor({ permissions: ["HR.PAYROLL.ACCESS"] });

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(repo)) fn.mockResolvedValue(0);
  periodRepo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 1, name: "ICU" });
  deptRepo.listScopedDepartments.mockImplementation(fakeListScopedDepartments);
});

describe("payrollPrecheckService.run", () => {
  it("a clean month has no blockers and no warnings", async () => {
    await expect(payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" })).resolves.toEqual({ blockers: [], warnings: [] });
  });

  it("one pending regularisation is a blocker with count 1 and a link; the month bounds and the department are passed down", async () => {
    repo.countPendingRegularizations.mockResolvedValue(1);
    const { blockers, warnings } = await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" });
    expect(blockers).toEqual([expect.objectContaining({ code: "PENDING_REGULARIZATIONS", count: 1, href: "/hr/attendance-report" })]);
    expect(typeof blockers[0].label).toBe("string");
    expect(warnings).toEqual([]);
    expect(repo.countPendingRegularizations).toHaveBeenCalledWith(DEPT, { first: "2026-03-01", last: "2026-03-31" }, CONN);
  });

  it("every count is asked for the department (never the organization)", async () => {
    await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" });
    const range = { first: "2026-03-01", last: "2026-03-31" };
    for (const name of ["countPendingRegularizations", "countPendingOneHour", "countPendingLeave", "countUnpublishedRoster", "countWithoutWageLines"]) {
      expect(repo[name]).toHaveBeenCalledWith(DEPT, range, CONN);
    }
    expect(repo.countOtherLockedMonths).toHaveBeenCalledWith(DEPT, "2026-03", CONN);
  });

  it("the other Locked months are read with a locking read only when the start asks for it", async () => {
    await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03", lockOtherMonths: true });
    expect(repo.countOtherLockedMonths).toHaveBeenLastCalledWith(DEPT, "2026-03", CONN, { lock: true });
    repo.countOtherLockedMonths.mockClear();
    await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" }); // the screen's read-only check
    expect(repo.countOtherLockedMonths).toHaveBeenLastCalledWith(DEPT, "2026-03", CONN);
  });

  it("reports every blocker code with its screen", async () => {
    for (const name of ["countPendingRegularizations", "countPendingOneHour", "countPendingLeave", "countUnpublishedRoster", "countOtherLockedMonths"]) repo[name].mockResolvedValue(2);
    const { blockers } = await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" });
    expect(blockers.map((b) => b.code)).toEqual(["PENDING_REGULARIZATIONS", "PENDING_ONE_HOUR", "PENDING_LEAVE", "ROSTER_UNPUBLISHED", "OTHER_MONTH_LOCKED"]);
    expect(blockers.find((b) => b.code === "PENDING_LEAVE").href).toBe("/hr/leave/applications");
    expect(blockers.find((b) => b.code === "ROSTER_UNPUBLISHED").href).toBe("/hr/roster");
  });

  it("another locked month is worded for the department", async () => {
    repo.countOtherLockedMonths.mockResolvedValue(1);
    const { blockers } = await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" });
    expect(blockers).toEqual([{ code: "OTHER_MONTH_LOCKED", label: "Another month of this department is still locked", count: 1, href: "/hr/payroll" }]);
  });

  it("an employee without pay lines is a warning only, never a blocker", async () => {
    repo.countWithoutWageLines.mockResolvedValue(4);
    const { blockers, warnings } = await payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-03" });
    expect(blockers).toEqual([]);
    expect(warnings).toEqual([expect.objectContaining({ code: "NO_WAGE_LINES", count: 4, href: "/hr/wages" })]);
  });

  it("refuses a month that is not YYYY-MM", async () => {
    await expect(payrollPrecheckService.run(CONN, { departmentId: DEPT, month: "2026-13" })).rejects.toThrow();
  });
});

describe("payrollPrecheckService.get", () => {
  it("needs HR.PAYROLL.ACCESS", async () => {
    await expect(payrollPrecheckService.get(makeActor({ permissions: [] }), { departmentId: DEPT, month: "2026-03" })).rejects.toThrow();
  });

  it("is refused outside the scope of the right", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [99], departmentIds: [98] } } });
    await expect(payrollPrecheckService.get(scoped, { departmentId: DEPT, month: "2026-03" })).rejects.toThrow();
  });

  it("is allowed with the department in scope", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [DEPT] } } });
    await expect(payrollPrecheckService.get(scoped, { departmentId: DEPT, month: "2026-03" })).resolves.toEqual({ blockers: [], warnings: [] });
  });

  it("is allowed with the department's organization in scope", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [ORG] } } });
    await expect(payrollPrecheckService.get(scoped, { departmentId: DEPT, month: "2026-03" })).resolves.toEqual({ blockers: [], warnings: [] });
  });

  it("is allowed to an actor scoped to the parent department Nursing for its child ICU, and reads the tree on the pool", async () => {
    const nursingScoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [NURSING] } } });
    await expect(payrollPrecheckService.get(nursingScoped, { departmentId: DEPT, month: "2026-03" })).resolves.toEqual({ blockers: [], warnings: [] });
    expect(deptRepo.listScopedDepartments).toHaveBeenCalledWith(1, { all: false, organizationIds: [], departmentIds: [NURSING], self: false });
  });

  it("is refused to a Nursing-scoped actor for Housekeeping, and to an ICU-scoped actor for the parent Nursing", async () => {
    const nursingScoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [NURSING] } } });
    periodRepo.findDepartment.mockResolvedValue({ id: HOUSEKEEPING, organizationId: ORG, campusId: 1, name: "Housekeeping" });
    await expect(payrollPrecheckService.get(nursingScoped, { departmentId: HOUSEKEEPING, month: "2026-03" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const icuScoped = makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { departmentIds: [ICU] } } });
    periodRepo.findDepartment.mockResolvedValue({ id: NURSING, organizationId: ORG, campusId: 1, name: "Nursing" });
    await expect(payrollPrecheckService.get(icuScoped, { departmentId: NURSING, month: "2026-03" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.countPendingLeave).not.toHaveBeenCalled();
  });

  it("reads no department tree for a campus-wide or an organization scope", async () => {
    await payrollPrecheckService.get(viewer, { departmentId: DEPT, month: "2026-03" });
    await payrollPrecheckService.get(makeActor({ permissions: [], scoped: { "HR.PAYROLL.ACCESS": { organizationIds: [ORG] } } }), { departmentId: DEPT, month: "2026-03" });
    expect(deptRepo.listScopedDepartments).not.toHaveBeenCalled();
  });

  it("returns the check for a department of the actor's campus", async () => {
    repo.countPendingLeave.mockResolvedValue(3);
    const result = await payrollPrecheckService.get(viewer, { departmentId: DEPT, month: "2026-03" });
    expect(result.blockers).toEqual([expect.objectContaining({ code: "PENDING_LEAVE", count: 3 })]);
    expect(repo.countPendingLeave).toHaveBeenCalledWith(DEPT, { first: "2026-03-01", last: "2026-03-31" }, undefined);
  });

  it("a department of another campus is not found", async () => {
    periodRepo.findDepartment.mockResolvedValue({ id: DEPT, organizationId: ORG, campusId: 2, name: "ICU" });
    await expect(payrollPrecheckService.get(viewer, { departmentId: DEPT, month: "2026-03" })).rejects.toThrow();
  });

  it("an unknown department is not found", async () => {
    periodRepo.findDepartment.mockResolvedValue(null);
    await expect(payrollPrecheckService.get(viewer, { departmentId: DEPT, month: "2026-03" })).rejects.toThrow();
  });

  it("refuses an input without a department", async () => {
    await expect(payrollPrecheckService.get(viewer, { organizationId: ORG, month: "2026-03" })).rejects.toThrow();
  });
});
