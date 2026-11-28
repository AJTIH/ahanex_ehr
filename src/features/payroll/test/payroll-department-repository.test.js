import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/mysql", () => ({ db: {} }));

const { listScopedDepartments, listDepartmentTree } = await import("@/features/payroll/repositories/payrollDepartmentRepository");

// Payroll must never work from a silently shortened department list: a department cut off by name would not be paid, listed or covered. The reads ask the
// database for one row more than the cap and fail loudly when it comes back.
const row = (id) => ({ id, name: `Department ${String(id).padStart(4, "0")}`, parent_department_id: null, organization_id: 3, organization_name: "Hospital", is_active: 1, depth: 0 });
const rows = (n) => Array.from({ length: n }, (_, i) => row(i + 1));
const conn = (n) => ({ execute: vi.fn(async () => [rows(n)]) });
const CAMPUS_WIDE = { all: true, organizationIds: [], departmentIds: [] };

describe("payrollDepartmentRepository: the department cap", () => {
  it("asks for one row more than the cap, so a longer list can be told from one that just fits", async () => {
    const c = conn(3);
    await listScopedDepartments(1, CAMPUS_WIDE, c);
    expect(c.execute.mock.calls[0][0]).toMatch(/LIMIT 1001$/);
    const t = conn(3);
    await listDepartmentTree(1, [30], t);
    expect(t.execute.mock.calls[0][0]).toMatch(/LIMIT 1001$/);
  });

  it("a list of exactly 1000 departments is returned whole, with no department cut off", async () => {
    expect(await listScopedDepartments(1, CAMPUS_WIDE, conn(1000))).toHaveLength(1000);
    expect(await listDepartmentTree(1, [30], conn(1000))).toHaveLength(1000);
  });

  it("more than 1000 departments fails loudly instead of returning the first 1000 by name", async () => {
    await expect(listScopedDepartments(1, CAMPUS_WIDE, conn(1001))).rejects.toThrow(/at most 1000 departments/);
    await expect(listScopedDepartments(1, { all: false, organizationIds: [3], departmentIds: [] }, conn(1001))).rejects.toThrow(/at most 1000 departments/);
    await expect(listDepartmentTree(1, [30], conn(1001))).rejects.toThrow(/at most 1000 departments/);
  });

  it("a scope that covers nothing reads nothing", async () => {
    const c = conn(5);
    expect(await listScopedDepartments(1, { all: false, organizationIds: [], departmentIds: [] }, c)).toEqual([]);
    expect(await listDepartmentTree(1, [], c)).toEqual([]);
    expect(c.execute).not.toHaveBeenCalled();
  });
});
