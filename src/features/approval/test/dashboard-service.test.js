import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/approval/repositories/dashboardRepository", () => ({ openCounts: vi.fn(), countByStatus: vi.fn(), averageHoursByWorkflow: vi.fn() }));

const repo = await import("@/features/approval/repositories/dashboardRepository");
const { dashboardService, resolveRange, MAX_RANGE_DAYS } = await import("@/features/approval/services/dashboardService");
const admin = makeActor({ id: 10, permissions: ["APPROVAL_DASHBOARD.ACCESS", "APPROVAL_DASHBOARD.VIEW"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.openCounts.mockResolvedValue({ waiting: 3, held: 1, overdue: 2, failedActions: 0 });
  repo.countByStatus.mockResolvedValue([{ status: "APPROVED", n: 5 }]);
  repo.averageHoursByWorkflow.mockResolvedValue([{ name: "Probation confirmation approval", documentType: "PROBATION_CONFIRMATION", n: 5, hours: 12.34 }]);
});

describe("resolveRange", () => {
  it("defaults to the last 30 days ending today", () => {
    expect(resolveRange({}, "2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("refuses a range of more than 366 days, an end before the start and an impossible date", () => {
    expect(MAX_RANGE_DAYS).toBe(366);
    expect(() => resolveRange({ from: "2025-01-01", to: "2026-11-30" }, "2026-11-30")).toThrow(/at most 366/);
    expect(() => resolveRange({ from: "2026-11-10", to: "2026-11-01" })).toThrow(/cannot be before/);
    expect(() => resolveRange({ from: "2026-02-31", to: "2026-03-05" })).toThrow(/real dates/);
  });

  it("accepts exactly 366 days", () => {
    expect(() => resolveRange({ from: "2026-01-01", to: "2027-01-01" })).not.toThrow();
  });
});

describe("dashboardService.summary", () => {
  it("returns the open counts, a count for every status (zero when none) and rounded averages", async () => {
    const data = await dashboardService.summary(admin, { from: "2026-11-01", to: "2026-11-30" });
    expect(data.open).toEqual({ waiting: 3, held: 1, overdue: 2, failedActions: 0 });
    expect(data.byStatus).toEqual({ PENDING: 0, APPROVED: 5, REJECTED: 0, RETURNED: 0, CANCELLED: 0 });
    expect(data.averages).toEqual([{ name: "Probation confirmation approval", kindLabel: "Probation confirmation", approved: 5, hours: 12.3 }]);
    expect(repo.countByStatus).toHaveBeenCalledWith(1, "2026-11-01", "2026-11-30");
  });

  it("does not query when the range is refused", async () => {
    await expect(dashboardService.summary(admin, { from: "2020-01-01", to: "2026-11-30" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.countByStatus).not.toHaveBeenCalled();
  });
});

authorizationCases({
  name: "dashboardService.summary",
  right: "APPROVAL_DASHBOARD.VIEW",
  call: (a) => dashboardService.summary(a, { from: "2026-11-01", to: "2026-11-30" }),
  untouched: () => expect(repo.openCounts).not.toHaveBeenCalled(),
});
