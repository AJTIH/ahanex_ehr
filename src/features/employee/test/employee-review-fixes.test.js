import { describe, expect, it } from "vitest";
import { cleanPersonName, endReasonFor } from "@/features/employee/import/employee-map";
import { normalizeStage, planEmployee, validateDecision } from "@/features/employee/import/employee-plan";
import { buildPersonLoad } from "@/features/employee/import/employee-load";
import { activitySql } from "@/features/employee/import/employee-queries";

const TODAY = "2026-11-21";
const master = (patch = {}) => ({ emId: 1, emNo: 100, name: "ASHA K", status: 1, doj: "2020-01-01", actualDoj: null, category: 1, branch: "TMCH", deptId: 1, sectId: 2, desgId: 3, ...patch });
const plan = (m, extra = {}, decisions = null) => planEmployee({ master: m, contracts: [], logs: [], activity: [], inactive: null, ...extra }, decisions, TODAY);

describe("review fixes: names, flags, queries", () => {
  it("cleans person names without the list-entry rules", () => {
    expect(cleanPersonName("ANITHA A")).toBe("Anitha A");
    expect(cleanPersonName("K.P. NAIR")).toBe("K.P. Nair");
    expect(cleanPersonName("  joy   mathew. ")).toBe("Joy Mathew");
  });
  it("reads a text '0' resign flag as not resigned", () => {
    expect(endReasonFor({ resignStatus: "0", unauthorisedAbsent: false, retirementDate: null, endDate: "2024-01-01" })).toBe("OTHER");
    expect(endReasonFor({ resignStatus: "1", unauthorisedAbsent: false, retirementDate: null, endDate: "2024-01-01" })).toBe("RESIGNED");
  });
  it("ignores zero dates when taking the first and last day", () => {
    expect(activitySql({ table: "punch_master", date: "duty_day" })).toContain(">= '1900-01-01'");
  });
});

describe("HR decisions are validated, never thrown on", () => {
  const ok = [{ empNo: 100, stage: "Permanent", termStart: "2021-01-01", termEnd: null }];
  it("accepts a label or a code for the stage", () => {
    expect(normalizeStage("Contract")).toBe("CONTRACT");
    expect(normalizeStage("post_retirement")).toBe("POST_RETIREMENT");
    expect(normalizeStage("nonsense")).toBeUndefined();
    expect(validateDecision(ok, 100).terms[0].stage).toBe("PERMANENT");
  });
  it.each([
    [[{ empNo: 100, stage: "CONTRACT", termStart: "21/11/2026", termEnd: null }], "start_date"],
    [[{ empNo: 100, stage: "BOGUS", termStart: "2021-01-01", termEnd: null }], "stage"],
    [[{ empNo: 99, stage: "CONTRACT", termStart: "2021-01-01", termEnd: null }], "current_number_missing"],
    [[{ empNo: 100, stage: "CONTRACT", termStart: "2021-01-01", termEnd: null }, { empNo: 100, stage: "CONTRACT", termStart: "2022-01-01", termEnd: null }], "duplicate_number"],
    [[{ empNo: 50, stage: "CONTRACT", termStart: "2020-01-01", termEnd: "2021-06-01" }, { empNo: 100, stage: "PERMANENT", termStart: "2021-01-01", termEnd: null }], "overlap"],
    [[{ empNo: 50, stage: "CONTRACT", termStart: "2020-01-01", termEnd: null }, { empNo: 100, stage: "PERMANENT", termStart: "2021-01-01", termEnd: null }], "end_date"],
  ])("blocks a bad decision (%#) as %s instead of crashing", (rows, problem) => {
    expect(validateDecision(rows, 100).problem).toBe(problem);
    const result = plan(master(), {}, { chain: rows });
    expect(result.blocking).toContain("decision_invalid");
    expect(result.plan).toBeUndefined();
  });
});

describe("planner: bad dates become blocks", () => {
  it("blocks a person whose end date is before the start of their last term", () => {
    const result = plan(master({ status: 0, resignDate: "2019-06-01", doj: "2020-01-01" }), { inactive: { resignDate: "2019-06-01", resignStatus: 1, absentDate: null } });
    expect(result.issues).toContain("doj_after_end");
  });
  it("does not call someone retired from a retirement date before joining", () => {
    const result = plan(master({ status: 0, retirementDate: "2010-01-01", doj: "2020-01-01" }), { inactive: { resignDate: "2024-01-01", resignStatus: 0, absentDate: null } });
    expect(result.plan.employment.endReason).toBe("OTHER");
  });
  it("only a punch may move the start earlier than the joining date", () => {
    const duty = plan(master(), { activity: [{ source: "hrm_duty_plan", empNo: 100, firstDate: "2019-01-01", lastDate: "2020-01-01" }] });
    expect(duty.plan.employment.startedOn).toBe("2020-01-01");
    const punch = plan(master(), { activity: [{ source: "punch_master", empNo: 100, firstDate: "2019-01-01", lastDate: "2020-01-01" }] });
    expect(punch.plan.employment.startedOn).toBe("2019-01-01");
  });
});

describe("loader: late changes are reported, not applied", () => {
  const entry = { emId: 1, issues: [], blocking: [], plan: { person: { fullName: "A" }, employment: { empId: 1, startedOn: "2020-01-01" }, terms: [{ employeeNo: 100, stage: "PERMANENT", termStart: "2020-01-01", termEnd: null, status: "LEFT", placement: { branch: "TMCH" } }], numbers: [] } };
  const ctx = (summary) => ({ existing: { employmentIdByEmpId: new Map([[1, 7]]), termOwnerByNo: new Map([[100, 7]]), employmentSummary: new Map([[7, summary]]) } });
  it("reports a status change after the first load", () => {
    expect(buildPersonLoad(entry, ctx({ count: 1, lastNo: 100, lastStatus: "ACTIVE" })).conflicts).toEqual(["plan_changed:status"]);
  });
  it("reports a new term", () => {
    expect(buildPersonLoad(entry, ctx({ count: 2, lastNo: 100, lastStatus: "LEFT" })).conflicts).toEqual(["plan_changed:terms"]);
  });
  it("skips quietly when nothing changed", () => {
    expect(buildPersonLoad(entry, ctx({ count: 1, lastNo: 100, lastStatus: "LEFT" })).skip).toBe("already_loaded");
  });
});

describe("a resigned-but-active person can be cleared by an HR decision", () => {
  const m = master({ status: 1, resignDate: "2024-03-31" });
  it("is blocked without a decision", () => {
    expect(plan(m, { inactive: { resignDate: "2024-03-31", resignStatus: 1, absentDate: null } }).blocking).toContain("status_active_but_resigned");
  });
  it("loads as left once HR has decided", () => {
    const r = plan(m, { inactive: { resignDate: "2024-03-31", resignStatus: 1, absentDate: null } }, { chain: [{ empNo: 100, stage: "PERMANENT", termStart: "2020-01-01", termEnd: null }] });
    expect(r.blocking).toEqual([]);
    expect(r.plan.terms.at(-1).status).toBe("LEFT");
    expect(r.plan.employment.endReason).toBe("RESIGNED");
  });
});

describe("loader: HR's designation override for a person with none", () => {
  const base = (desgId) => ({ emId: 1240, issues: [], blocking: [], plan: { person: { fullName: "A" }, employment: { empId: 1240, startedOn: "2020-01-01", endedOn: null, endReason: null }, terms: [{ employeeNo: 11042, stage: "NATS", termStart: "2020-01-01", termEnd: null, status: "ACTIVE", closedReason: null, previousIndex: null, probation: null, placement: { branch: "TMCH", deptId: 24, sectId: 35, desgId } }], numbers: [{ legacyEmNo: 11042, termIndex: 0, evidence: "master" }] } });
  const ctx = (overrides) => ({
    orgCodeByBranch: new Map([["TMCH", "TMH"]]), orgIdByCode: new Map([["TMH", 1]]), structure: new Map([["department|TMH|24", 68], ["section|TMH|35", 194]]),
    categoryIdByStage: new Map([["NATS", 5]]), staffGroupIdByLegacy: new Map(), personKeyByEmId: new Map(), placementOverrides: overrides,
    existing: { employmentIdByEmpId: new Map(), termOwnerByNo: new Map() },
  });
  it("is a conflict without an override", () => {
    expect(buildPersonLoad(base(null), ctx(new Map())).conflicts).toEqual(["placement_unmapped:11042"]);
  });
  it("loads with HR's designation", () => {
    const r = buildPersonLoad(base(null), ctx(new Map([["1240", 77]])));
    expect(r.conflicts).toEqual([]);
    expect(r.steps.find((s) => s.type === "insertAssignment").designationId).toBe(77);
  });
});

describe("placeholder Emp No 0 never becomes a term", () => {
  it("ignores 0 / blank numbers from the daily tables", async () => {
    const { buildChain } = await import("@/features/employee/import/chain");
    const result = buildChain({
      current: { empNo: 500, doj: "2020-01-01" },
      contracts: [], logs: [],
      activity: [{ source: "hrm_emp_wage_log", empNo: 0, firstDate: "2023-01-01", lastDate: "2023-06-01" }, { source: "punch_master", empNo: 500, firstDate: "2020-01-02", lastDate: "2026-01-01" }],
    });
    expect(result.terms.map((t) => t.empNo)).toEqual([500]);
  });
});
