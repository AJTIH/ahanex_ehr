import { describe, expect, it } from "vitest";
import { buildPersonLoad, overlappingEmployments, personKeysFromDecisions, reconcileLoad } from "@/features/employee/import/employee-load";

const placement = { branch: "TMCH", deptId: 2, sectId: 20, desgId: 7, institutionTypeId: 3 };
const term = (employeeNo, patch = {}) => ({ employeeNo, stage: "CONTRACT", termStart: "2024-06-01", termEnd: "2025-05-31", status: "CLOSED", closedReason: "RENEWED", previousIndex: null, placement, probation: null, ...patch });
const entry = (patch = {}) => ({
  emId: 1042,
  issues: [],
  blocking: [],
  plan: {
    person: { fullName: "Asha K Nair", mobileNo: "9847012345", email: null },
    employment: { empId: 1042, startedOn: "2024-06-01", endedOn: null, endReason: null },
    terms: [term(900, { stage: "PERMANENT", termEnd: null, status: "ACTIVE", closedReason: null })],
    numbers: [{ legacyEmNo: 900, termIndex: 0, evidence: "master punch_master" }],
  },
  ...patch,
});
const ctx = (patch = {}) => ({
  orgCodeByBranch: new Map([["TMCH", "TMH"]]),
  orgIdByCode: new Map([["TMH", 1]]),
  structure: new Map([["department|TMH|2", 50], ["section|TMH|20", 51], ["designation|TMH|7", 70]]),
  categoryIdByStage: new Map([["PERMANENT", 4], ["CONTRACT", 3], ["TRAINEE", 2], ["NATS", 1]]),
  staffGroupIdByLegacy: new Map([["3", 9]]),
  existing: { employmentIdByEmpId: new Map(), termOwnerByNo: new Map() },
  personKeyByEmId: new Map(),
  ...patch,
});
const types = (load) => load.steps.map((s) => s.type);

describe("buildPersonLoad — the step list", () => {
  it("one ACTIVE term: person, employment, term, assignment, number map, in that order", () => {
    const load = buildPersonLoad(entry(), ctx());
    expect(load.conflicts).toEqual([]);
    expect(types(load)).toEqual(["ensurePerson", "insertEmployment", "insertTerm", "insertAssignment", "insertNumberMap"]);
    expect(load.steps[1]).toMatchObject({ empId: 1042, startedOn: "2024-06-01", endedOn: null });
    expect(load.steps[2]).toMatchObject({ employeeNo: 900, categoryId: 4, organizationId: 1, staffGroupId: 9, status: "ACTIVE", leftOn: null });
    expect(load.steps[3]).toMatchObject({ departmentId: 51, designationId: 70, effectiveFrom: "2024-06-01", effectiveTo: null }); // the section is the department
  });

  it("three terms: each gets its term, assignment and number; the closed ones carry their end and reason, the previous term is linked", () => {
    const e = entry();
    e.plan.terms = [term(300), term(500, { termStart: "2025-06-01", termEnd: "2026-05-31", previousIndex: 0 }), term(900, { stage: "PERMANENT", termStart: "2026-06-01", termEnd: null, status: "ACTIVE", closedReason: null, previousIndex: 1 })];
    e.plan.numbers = [300, 500, 900].map((n, i) => ({ legacyEmNo: n, termIndex: i, evidence: "contract" }));
    const load = buildPersonLoad(e, ctx());
    expect(types(load).filter((t) => t === "insertTerm")).toHaveLength(3);
    expect(types(load).filter((t) => t === "insertNumberMap")).toHaveLength(3);
    const terms = load.steps.filter((s) => s.type === "insertTerm");
    expect(terms.map((t) => [t.employeeNo, t.status, t.closedReason, t.previousIndex])).toEqual([[300, "CLOSED", "RENEWED", null], [500, "CLOSED", "RENEWED", 0], [900, "ACTIVE", null, 1]]);
    const assignments = load.steps.filter((s) => s.type === "insertAssignment");
    expect(assignments.map((a) => a.effectiveTo)).toEqual(["2025-05-31", "2026-05-31", null]);
  });

  it("a person who left: the LEFT term has the leaving date and the assignment ends with it", () => {
    const e = entry();
    e.plan.employment = { empId: 1042, startedOn: "2020-01-01", endedOn: "2025-03-31", endReason: "RESIGNED" };
    e.plan.terms = [term(900, { stage: "PERMANENT", termStart: "2020-01-01", termEnd: "2025-03-31", status: "LEFT", closedReason: null })];
    const load = buildPersonLoad(e, ctx());
    expect(load.steps[1]).toMatchObject({ endedOn: "2025-03-31", endReason: "RESIGNED" });
    expect(load.steps.find((s) => s.type === "insertTerm")).toMatchObject({ status: "LEFT", leftOn: "2025-03-31" });
    expect(load.steps.find((s) => s.type === "insertAssignment").effectiveTo).toBe("2025-03-31");
  });

  it("adds a probation step when the plan has one, and never lets an assignment end before it starts", () => {
    const e = entry();
    e.plan.terms = [term(900, { termStart: "2026-09-01", termEnd: "2026-08-01", status: "LEFT", closedReason: null, probation: { startedOn: "2026-09-01", confirmedOn: null } })];
    const load = buildPersonLoad(e, ctx());
    expect(types(load)).toContain("insertProbation");
    expect(load.steps.find((s) => s.type === "insertAssignment").effectiveTo).toBe("2026-09-01");
  });

  it("keeps legacy numbers above 2^31 as numbers", () => {
    const e = entry();
    e.plan.terms[0].employeeNo = 5_000_000_123;
    e.plan.numbers[0].legacyEmNo = 5_000_000_123;
    const load = buildPersonLoad(e, ctx());
    expect(load.steps.find((s) => s.type === "insertTerm").employeeNo).toBe(5_000_000_123);
  });
});

describe("buildPersonLoad — what it refuses and skips (Review Focus 1-3)", () => {
  it("skips a blocked person and a person without a plan", () => {
    expect(buildPersonLoad(entry({ blocking: ["overlap_over_31_days"] }), ctx())).toMatchObject({ skip: "blocked", steps: [] });
    expect(buildPersonLoad(entry({ plan: null }), ctx())).toMatchObject({ skip: "no_plan" });
  });

  it("skips a person whose Emp ID is already loaded, and reports a number of this plan that belongs to another employment", () => {
    const loaded = ctx({ existing: { employmentIdByEmpId: new Map([[1042, 77]]), termOwnerByNo: new Map([[900, 77]]) } });
    expect(buildPersonLoad(entry(), loaded)).toMatchObject({ skip: "already_loaded", steps: [], conflicts: [] });
    const clash = ctx({ existing: { employmentIdByEmpId: new Map([[1042, 77]]), termOwnerByNo: new Map([[900, 5]]) } });
    expect(buildPersonLoad(entry(), clash).conflicts).toEqual(["number_in_use:900"]);
  });

  it("reports a conflict, and writes nothing, when a number is already used by another person", () => {
    const used = ctx({ existing: { employmentIdByEmpId: new Map(), termOwnerByNo: new Map([[900, 5]]) } });
    const load = buildPersonLoad(entry(), used);
    expect(load.steps).toEqual([]);
    expect(load.conflicts).toEqual(["number_in_use:900"]);
  });

  it("reports an unmapped branch, department, designation or category instead of guessing", () => {
    expect(buildPersonLoad(entry(), ctx({ orgCodeByBranch: new Map() })).conflicts[0]).toContain("branch_unmapped");
    expect(buildPersonLoad(entry(), ctx({ structure: new Map() })).conflicts[0]).toContain("placement_unmapped");
    expect(buildPersonLoad(entry(), ctx({ categoryIdByStage: new Map() })).conflicts[0]).toContain("category_missing");
  });

  it("falls back to the department when the person has no section", () => {
    const e = entry();
    e.plan.terms[0].placement = { ...placement, sectId: null };
    expect(buildPersonLoad(e, ctx()).steps.find((s) => s.type === "insertAssignment").departmentId).toBe(50);
  });
});

describe("rehire groups", () => {
  it("makes one shared person only when every row of the group says 'same person'", () => {
    const rows = [
      { group: "1", em_id: "10", decision: "same person" }, { group: "1", em_id: "11", decision: "Same Person " },
      { group: "2", em_id: "20", decision: "same person" }, { group: "2", em_id: "21", decision: "different people" },
      { group: "3", em_id: "30", decision: "" }, { group: "3", em_id: "31", decision: "same person" },
    ];
    const keys = personKeysFromDecisions(rows);
    expect(keys.get("10")).toBe("g1");
    expect(keys.get("11")).toBe("g1");
    expect([...keys.keys()].sort()).toEqual(["10", "11"]); // twins and unanswered groups stay separate
  });

  it("two members of a group share the person key, others get their own", () => {
    const shared = ctx({ personKeyByEmId: new Map([["1042", "g1"]]) });
    expect(buildPersonLoad(entry(), shared).steps[0].key).toBe("g1");
    expect(buildPersonLoad(entry(), ctx()).steps[0].key).toBe("p1042");
  });

  it("refuses a 'same person' pair whose employments overlap in time", () => {
    const a = { emId: 1, plan: { employment: { startedOn: "2020-01-01", endedOn: "2022-01-01" } } };
    const b = { emId: 2, plan: { employment: { startedOn: "2021-06-01", endedOn: null } } };
    const c = { emId: 3, plan: { employment: { startedOn: "2022-06-01", endedOn: null } } };
    expect(overlappingEmployments([a, b])).toEqual([1, 2]);
    expect(overlappingEmployments([a, c])).toBeNull();
  });
});

describe("reconcileLoad", () => {
  it("balances when every person is in exactly one bucket", () => {
    expect(reconcileLoad(10, { loaded: 6, skipped: 2, conflicts: 1, blocked: 1, failed: 0 }).balanced).toBe(true);
    expect(reconcileLoad(10, { loaded: 6, skipped: 2, conflicts: 1, blocked: 0, failed: 0 }).balanced).toBe(false);
  });
});
