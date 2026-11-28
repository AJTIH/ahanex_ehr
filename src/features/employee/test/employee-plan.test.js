import { describe, expect, it } from "vitest";
import { planEmployee } from "@/features/employee/import/employee-plan";

const TODAY = "2026-11-21";
const master = (patch = {}) => ({
  emId: 1042, emNo: 900, name: "ASHA  K NAIR", mobile: "9847012345", email: "asha@example.com", status: 1,
  doj: "2020-01-01", actualDoj: null, retirementDate: "2050-01-31", contractEnd: null, probEnd: null, confEnd: null, probationStatus: 0,
  category: 1, branch: "TMCH", deptId: 2, sectId: 20, desgId: 7, institutionTypeId: 3,
  resignStatus: 0, resignDate: null, absentStatus: 0, absentDate: null, ...patch,
});
const contract = (empNo, start, end) => ({ empNo, start, end });
const act = (empNo, firstDate, lastDate, source = "punch_master") => ({ source, empNo, firstDate, lastDate });
const plan = (source, decisions = null) => planEmployee({ master: master(), contracts: [], logs: [], activity: [], inactive: null, ...source }, decisions, TODAY);

describe("planEmployee — the shapes of a career", () => {
  it("a permanent employee with one number: one ACTIVE term, no end, no probation long after joining", () => {
    const { plan: p, issues, blocking } = plan({ activity: [act(900, "2020-01-03", "2026-11-20")] });
    expect(blocking).toEqual([]);
    expect(issues).toEqual([]);
    expect(p.person).toEqual({ fullName: "Asha K Nair", mobileNo: "9847012345", email: "asha@example.com" });
    expect(p.employment).toEqual({ empId: 1042, startedOn: "2020-01-01", endedOn: null, endReason: null });
    expect(p.terms).toHaveLength(1);
    expect(p.terms[0]).toMatchObject({ employeeNo: 900, stage: "PERMANENT", status: "ACTIVE", termStart: "2020-01-01", termEnd: null, closedReason: null, previousIndex: null, probation: null });
    expect(p.numbers).toEqual([{ legacyEmNo: 900, termIndex: 0, evidence: "master punch_master" }]);
  });

  it("a contract renewed twice: three terms, the first two CLOSED as RENEWED, the last ACTIVE with the contract end", () => {
    const { plan: p, blocking } = plan({
      master: master({ category: 2, contractEnd: "2027-05-31", doj: "2024-06-01" }),
      contracts: [contract(300, "2024-06-01", "2025-05-31"), contract(500, "2025-06-01", "2026-05-31"), contract(900, "2026-06-01", "2027-05-31")],
      activity: [act(300, "2024-06-03", "2025-05-30"), act(500, "2025-06-02", "2026-05-29"), act(900, "2026-06-02", "2026-11-20")],
    });
    expect(blocking).toEqual([]);
    expect(p.terms.map((t) => [t.employeeNo, t.stage, t.status, t.closedReason, t.previousIndex])).toEqual([
      [300, "CONTRACT", "CLOSED", "RENEWED", null],
      [500, "CONTRACT", "CLOSED", "RENEWED", 0],
      [900, "CONTRACT", "ACTIVE", null, 1],
    ]);
    expect(p.terms[2].termEnd).toBe("2027-05-31");
    expect(p.terms[0].termEnd).toBe("2025-05-31");
    expect(p.employment.endedOn).toBeNull();
  });

  it("a contract converted to permanent: CLOSED as CONVERTED, no probation on the permanent term", () => {
    const { plan: p } = plan({
      master: master({ category: 1, doj: "2024-06-01" }),
      contracts: [contract(300, "2024-06-01", "2025-05-31")],
      activity: [act(300, "2024-06-02", "2025-05-30"), act(900, "2025-06-02", "2026-11-20")],
    });
    expect(p.terms.map((t) => [t.stage, t.closedReason])).toEqual([["CONTRACT", "CONVERTED"], ["PERMANENT", null]]);
    expect(p.terms[1].probation).toBeNull();
  });

  it("a trainee who became a contract employee: the earlier term is a Trainee, COMPLETED", () => {
    const { plan: p, issues } = plan({
      master: master({ category: 2, doj: "2025-01-01", contractEnd: "2027-05-31" }),
      logs: [{ empNo: 200, doj: "2025-01-01" }],
      activity: [act(200, "2025-01-05", "2025-12-30"), act(900, "2026-01-02", "2026-11-20")],
    });
    expect(p.terms.map((t) => [t.stage, t.closedReason])).toEqual([["TRAINEE", "COMPLETED"], ["CONTRACT", null]]);
    expect(issues).toContain("earlier_term_category_inferred");
  });

  it("a person who left: the last term is LEFT, the employment ends with the resignation date and reason", () => {
    const { plan: p } = plan({ master: master({ status: 0, resignStatus: 1, resignDate: "2025-03-31" }), inactive: { resignDate: "2025-03-31", resignStatus: 1, absentDate: null }, activity: [act(900, "2020-01-03", "2025-03-30")] });
    expect(p.employment).toMatchObject({ endedOn: "2025-03-31", endReason: "RESIGNED" });
    expect(p.terms[0]).toMatchObject({ status: "LEFT", termEnd: "2025-03-31" });
  });

  it("a new joiner still inside probation gets a probation row; a confirmed one gets the confirmation date", () => {
    const fresh = plan({ master: master({ doj: "2026-09-01", category: 2 }) });
    expect(fresh.plan.terms[0].probation).toEqual({ startedOn: "2026-09-01", confirmedOn: null });
    const confirmed = plan({ master: master({ doj: "2026-01-01", category: 1, confEnd: "2026-06-30" }) });
    expect(confirmed.plan.terms[0].probation).toEqual({ startedOn: "2026-01-01", confirmedOn: "2026-06-30" });
  });
});

describe("planEmployee — the chain rules", () => {
  const two = (a, b) => ({ master: master({ category: 2, doj: "2024-01-01" }), contracts: [contract(300, a[0], a[1]), contract(900, b[0], b[1])] });

  it("R1: an overlap of 10 days is trimmed and flagged", () => {
    const { plan: p, issues, blocking } = plan(two(["2024-01-01", "2025-01-10"], ["2025-01-01", "2026-01-01"]));
    expect(blocking).toEqual([]);
    expect(issues).toContain("overlap_trimmed");
    expect(p.terms[0].termEnd).toBe("2024-12-31");
  });

  it("an overlap of 40 days blocks", () => {
    expect(plan(two(["2024-01-01", "2025-02-10"], ["2025-01-01", "2026-01-01"])).blocking).toContain("overlap_over_31_days");
  });

  it("a gap of more than 365 days blocks, and one of exactly 365 does not", () => {
    expect(plan(two(["2022-01-01", "2023-01-01"], ["2024-01-02", "2026-01-01"])).blocking).toContain("gap_over_365_days");
    expect(plan(two(["2022-01-01", "2023-01-01"], ["2024-01-01", "2026-01-01"])).blocking).not.toContain("gap_over_365_days");
  });

  it("a decision row replaces the chain and unblocks the person", () => {
    const blocked = two(["2024-01-01", "2025-02-10"], ["2025-01-01", "2026-01-01"]);
    const decisions = { chain: [{ empNo: 300, stage: "CONTRACT", termStart: "2024-01-01", termEnd: "2024-12-31" }, { empNo: 900, stage: "CONTRACT", termStart: "2025-01-01", termEnd: null }] };
    const { plan: p, issues, blocking } = plan(blocked, decisions);
    expect(blocking).toEqual([]);
    expect(issues).toContain("chain_from_decision");
    expect(p.terms.map((t) => [t.employeeNo, t.termStart, t.termEnd])).toEqual([[300, "2024-01-01", "2024-12-31"], [900, "2025-01-01", null]]);
  });

  it("a number seen only in daily data becomes a term and is flagged", () => {
    const { plan: p, issues } = plan({ master: master({ category: 2, doj: "2024-01-01" }), contracts: [contract(900, "2025-01-01", null)], activity: [act(410, "2024-01-05", "2024-12-20", "hrm_duty_plan"), act(900, "2025-01-03", "2026-01-01")] });
    expect(p.terms.map((t) => t.employeeNo)).toEqual([410, 900]);
    expect(issues).toContain("term_from_activity");
  });

  it("a number with no dates at all blocks", () => {
    expect(plan({ master: master({ doj: null, actualDoj: null }), contracts: [contract(300, null, null)] }).blocking.length).toBeGreaterThan(0);
  });
});

describe("planEmployee — status and data that contradict themselves (Review Focus 4)", () => {
  it("never loads someone active who has a resignation date in the past", () => {
    expect(plan({ master: master({ status: 1, resignDate: "2026-01-31" }) }).blocking).toContain("status_active_but_resigned");
  });

  it("a person who left without any date falls back and is flagged", () => {
    const { plan: p, issues } = plan({ master: master({ status: 0 }) });
    expect(issues).toContain("end_date_missing");
    expect(p.employment.endedOn).toBe("2020-01-01");
  });

  it("flags a joining date in the future, a leaving date before joining and a retirement before joining", () => {
    expect(plan({ master: master({ doj: "2027-01-01" }) }).issues).toContain("doj_in_future");
    expect(plan({ master: master({ status: 0, resignDate: "2019-01-01" }), inactive: { resignDate: "2019-01-01", resignStatus: 1 } }).issues).toContain("doj_after_end");
    expect(plan({ master: master({ retirementDate: "2019-12-31" }) }).issues).toContain("retirement_before_joining");
  });

  it("a joining date after the first activity starts the employment at the first activity", () => {
    const { plan: p, issues } = plan({ master: master({ doj: "2021-01-01" }), activity: [act(900, "2020-06-01", "2026-11-20")] });
    expect(p.employment.startedOn).toBe("2020-06-01");
    expect(issues).toContain("doj_after_first_activity");
  });

  it("an active permanent employee is ACTIVE and a status-0 one is LEFT, never the other way round", () => {
    expect(plan({ master: master({ status: 1 }) }).plan.terms[0].status).toBe("ACTIVE");
    expect(plan({ master: master({ status: 0, resignDate: "2024-01-01" }) }).plan.terms[0].status).toBe("LEFT");
  });
});

describe("planEmployee — people who are not imported, and messy text (Review Focus 5)", () => {
  it("skips a consultant and blocks an unknown category", () => {
    expect(plan({ master: master({ category: 11 }) })).toMatchObject({ skip: "consultancy" });
    expect(plan({ master: master({ category: 99 }) })).toMatchObject({ skip: "unknown_category", blocking: ["unknown_category"] });
  });

  it("cleans a name with double spaces and capitals, and keeps Malayalam", () => {
    expect(plan({ master: master({ name: "  ASHA   KUMARI. " }) }).plan.person.fullName).toBe("Asha Kumari");
    expect(plan({ master: master({ name: "അനു  കുമാർ" }) }).plan.person.fullName).toBe("അനു കുമാർ");
  });

  it("stores an invalid mobile or e-mail as nothing, flags it, and still plans the person", () => {
    const { plan: p, issues, blocking } = plan({ master: master({ mobile: "12", email: "not-an-email" }) });
    expect(p.person.mobileNo).toBeNull();
    expect(p.person.email).toBeNull();
    expect(issues).toEqual(expect.arrayContaining(["mobile_invalid", "email_invalid"]));
    expect(blocking).toEqual([]);
  });

  it("blocks an empty name", () => {
    expect(plan({ master: master({ name: "   " }) }).blocking).toContain("name_empty");
  });

  it("uses the injected date, never the clock", () => {
    const a = planEmployee({ master: master({ doj: "2026-09-01", category: 2 }), contracts: [], logs: [], activity: [], inactive: null }, null, "2026-09-10");
    const b = planEmployee({ master: master({ doj: "2026-09-01", category: 2 }), contracts: [], logs: [], activity: [], inactive: null }, null, "2027-09-10");
    expect(a.plan.terms[0].probation).not.toBeNull();
    expect(b.plan.terms[0].probation).toBeNull();
  });
});
