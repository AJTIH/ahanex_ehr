import { describe, expect, it } from "vitest";
import { buildChain, groupRehireCandidates } from "@/features/employee/import/chain";

const contract = (empNo, start, end) => ({ empNo, start, end });
const act = (source, empNo, firstDate, lastDate) => ({ source, empNo, firstDate, lastDate });

describe("buildChain", () => {
  it("orders a person's three numbers by their first day, with no issues when everything agrees", () => {
    const result = buildChain({
      current: { empNo: 900, doj: "2024-06-01" },
      contracts: [contract(300, "2024-06-01", "2025-05-31"), contract(500, "2025-06-01", "2026-05-31"), contract(900, "2026-06-01", null)],
      activity: [act("punch_master", 300, "2024-06-03", "2025-05-30"), act("punch_master", 500, "2025-06-02", "2026-05-29"), act("punch_master", 900, "2026-06-02", "2026-11-20")],
    });
    expect(result.terms.map((t) => t.empNo)).toEqual([300, 500, 900]);
    expect(result.terms[0]).toMatchObject({ firstDate: "2024-06-01", lastDate: "2025-05-31" });
    expect(result.terms[2].sources).toEqual(["contract", "master", "punch_master"]);
    expect(result.issues).toEqual([]);
  });

  it("recovers a number that exists only in daily data and flags it", () => {
    const result = buildChain({
      current: { empNo: 900, doj: "2025-01-01" },
      contracts: [contract(900, "2025-01-01", null)],
      activity: [act("hrm_duty_plan", 410, "2024-01-05", "2024-12-20"), act("punch_master", 900, "2025-01-03", "2026-01-01")],
    });
    expect(result.terms.map((t) => t.empNo)).toEqual([410, 900]);
    expect(result.issues).toContain("number_only_in_activity");
  });

  it("flags a current number that the contract table does not know", () => {
    const result = buildChain({
      current: { empNo: 900, doj: "2024-01-01" },
      contracts: [contract(300, "2024-01-01", "2025-01-01")],
      activity: [act("punch_master", 900, "2025-01-02", "2026-01-01"), act("punch_master", 300, "2024-01-02", "2024-12-31")],
    });
    expect(result.issues).toContain("current_no_missing_from_contracts");
  });

  it("does not flag the missing contract row of a person who has no contract rows at all", () => {
    const result = buildChain({ current: { empNo: 900, doj: "2024-01-01" }, activity: [act("punch_master", 900, "2024-01-02", "2026-01-01")] });
    expect(result.issues).toEqual([]);
    expect(result.terms).toEqual([{ empNo: 900, firstDate: "2024-01-02", lastDate: "2026-01-01", sources: ["master", "punch_master"] }]);
  });

  it("flags overlapping terms but not terms that meet on the same day", () => {
    const overlap = buildChain({
      current: { empNo: 2, doj: "2024-01-01" },
      contracts: [contract(1, "2024-01-01", "2025-03-01"), contract(2, "2025-01-01", null)],
    });
    expect(overlap.issues).toContain("overlapping_terms");
    const meet = buildChain({ current: { empNo: 2, doj: "2024-01-01" }, contracts: [contract(1, "2024-01-01", "2025-01-01"), contract(2, "2025-01-01", null)] });
    expect(meet.issues).not.toContain("overlapping_terms");
  });

  it("flags a gap of more than 365 days, and accepts exactly 365", () => {
    const wide = buildChain({ current: { empNo: 2, doj: "2022-01-01" }, contracts: [contract(1, "2022-01-01", "2023-01-01"), contract(2, "2024-01-02", null)] });
    expect(wide.issues).toContain("gap_over_365_days");
    const edge = buildChain({ current: { empNo: 2, doj: "2022-01-01" }, contracts: [contract(1, "2022-01-01", "2023-01-01"), contract(2, "2024-01-01", null)] });
    expect(edge.issues).not.toContain("gap_over_365_days");
  });

  it("flags a current number with no daily data, and a joining date after the first activity", () => {
    expect(buildChain({ current: { empNo: 5, doj: "2025-01-01" }, contracts: [contract(5, "2025-01-01", null)] }).issues).toContain("current_no_has_no_activity");
    const late = buildChain({ current: { empNo: 5, doj: "2025-02-01" }, activity: [act("punch_master", 5, "2025-01-10", "2025-06-01")] });
    expect(late.issues).toContain("doj_after_first_activity");
  });

  it("puts a number with no dates at the end and does not crash", () => {
    const result = buildChain({ current: { empNo: 7, doj: null }, contracts: [contract(7, null, null), contract(3, "2020-01-01", "2020-12-31")] });
    expect(result.terms.map((t) => t.empNo)).toEqual([3, 7]);
  });
});

describe("groupRehireCandidates", () => {
  const row = (emId, name, dob, extra = {}) => ({ emId, emNo: emId * 10, name, dob, doj: "2020-01-01", active: 0, ...extra });

  it("groups the same name and date of birth under different em_id, ignoring case, spaces and punctuation", () => {
    const groups = groupRehireCandidates([row(1, "ANU  K. NAIR", "1990-05-05"), row(2, "Anu K Nair", "1990-05-05"), row(3, "Anu K Nair", "1991-01-01"), row(4, "Binu", "1980-01-01")]);
    expect(groups).toHaveLength(1);
    expect(groups[0].members.map((m) => m.emId)).toEqual([1, 2]);
  });

  it("does not group two rows of the same em_id, or rows without a name or date of birth", () => {
    expect(groupRehireCandidates([row(1, "Anu", "1990-05-05"), row(1, "Anu", "1990-05-05")])).toEqual([]);
    expect(groupRehireCandidates([row(1, "", "1990-05-05"), row(2, "", "1990-05-05")])).toEqual([]);
    expect(groupRehireCandidates([row(1, "Anu", null), row(2, "Anu", null)])).toEqual([]);
  });

  it("keeps different Malayalam names apart", () => {
    expect(groupRehireCandidates([row(1, "കൊല്ലം", "1990-05-05"), row(2, "കോല്ലം", "1990-05-05")])).toEqual([]);
    expect(groupRehireCandidates([row(1, "കൊല്ലം", "1990-05-05"), row(2, "കൊല്ലം ", "1990-05-05")])).toHaveLength(1);
  });
});
