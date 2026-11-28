import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../../test-support/actors.js";
import { authorizationCases } from "../../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/completion/repositories/completionQueryRepository", () => ({ listFacts: vi.fn() }));
vi.mock("@/features/profile/completion/services/completionFieldService", () => ({ completionFieldService: { countedForCampus: vi.fn() } }));

const queries = await import("@/features/profile/completion/repositories/completionQueryRepository");
const { completionFieldService } = await import("@/features/profile/completion/services/completionFieldService");
const { completionService } = await import("@/features/profile/completion/services/completionService");

const viewer = makeActor({ permissions: ["HR.PROFILE.VIEW"] });
const row = (id, patch = {}) => ({ employee_id: id, person_id: 100 + id, full_name: `Person ${id}`, employee_no: `E${1000 + id}`, entered_by: "Hema", date_of_birth: "1990-01-01", grade_id: 1, is_doctor: 0, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  completionFieldService.countedForCampus.mockResolvedValue([{ fieldCode: "DOB", doctorOnly: false }, { fieldCode: "GRADE", doctorOnly: false }]);
  // Like the real query: the scope is part of the SQL, so a viewer scoped to organization 9 gets no rows of organization 3.
  const ROWS = [row(1), row(2, { grade_id: null }), row(3, { grade_id: null, date_of_birth: null })];
  queries.listFacts.mockImplementation(async (_campusId, scope) => (scope.sql === "1 = 1" || scope.params.includes(3) ? ROWS : []));
});

// The data scope is applied in SQL (scopeSql), so the cases below check what is handed to the query, not a filtered result.
authorizationCases({ name: "completionService.summary", right: "HR.PROFILE.VIEW", call: (a) => completionService.summary(a), untouched: () => expect(queries.listFacts).not.toHaveBeenCalled(), scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } }, outsideSeesNothing: (result) => expect(result.total).toBe(0) });
authorizationCases({ name: "completionService.listIncomplete", right: "HR.PROFILE.VIEW", call: (a) => completionService.listIncomplete(a), untouched: () => expect(queries.listFacts).not.toHaveBeenCalled(), scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } }, outsideSeesNothing: (result) => expect(result.total).toBe(0) });

describe("completionService scope", () => {
  it("hands the query the viewer's data scope: all of the campus, or only their organization", async () => {
    await completionService.summary(viewer);
    expect(queries.listFacts.mock.calls[0][1].sql).toBe("1 = 1");
    const scoped = makeActor({ permissions: [], scoped: { "HR.PROFILE.VIEW": { organizationIds: [3] } } });
    await completionService.summary(scoped);
    const { sql, params } = queries.listFacts.mock.calls[1][1];
    expect(sql).toContain("e.organization_id");
    expect(params).toContain(3);
  });
});

describe("completionService", () => {
  it("summarises complete against balance", async () => {
    await expect(completionService.summary(viewer)).resolves.toEqual({ total: 3, complete: 1, balance: 2, averagePercent: 50, percentComplete: 33 });
  });

  it("lists incomplete employees lowest first with who entered them", async () => {
    const list = await completionService.listIncomplete(viewer);
    expect(list.total).toBe(2);
    expect(list.rows.map((r) => [r.employeeId, r.percent, r.enteredBy])).toEqual([[3, 0, "Hema"], [2, 50, "Hema"]]);
  });

  it("pages the list and never returns a page larger than 50", async () => {
    queries.listFacts.mockResolvedValue(Array.from({ length: 120 }, (_, i) => row(i + 1, { grade_id: null })));
    const first = await completionService.listIncomplete(viewer, { page: 1, pageSize: 500 });
    expect(first.rows).toHaveLength(50);
    const third = await completionService.listIncomplete(viewer, { page: 3, pageSize: 50 });
    expect(third.rows).toHaveLength(20);
  });

  it("reports 100 percent for a campus with no active employees", async () => {
    queries.listFacts.mockResolvedValue([]);
    await expect(completionService.summary(viewer)).resolves.toMatchObject({ total: 0, averagePercent: 100, percentComplete: 100 });
  });
});
