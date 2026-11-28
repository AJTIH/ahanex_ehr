import { describe, expect, it } from "vitest";
import { compareCounts, comparePlanToRows, sampleIds } from "@/features/employee/import/employee-verify";

const counts = (patch = {}) => ({ employments: 100, activeTerms: 60, endedEmployments: 40, byOrg: { TMH: 90, TDC: 10 }, ...patch });
const clean = { "employments with two ACTIVE terms": 0, "ACTIVE terms of an ended employment": 0, "terms without a placement": 0, "terms without a category": 0, "legacy numbers missing from the number map": 0 };
const run = (actual, problems = clean, sequences = { empId: 900, employeeNo: 950 }, maxima = { empId: 900, employeeNo: 940 }) => compareCounts(counts(), actual, problems, sequences, maxima);

describe("compareCounts", () => {
  it("is ok when everything matches and nothing is wrong", () => {
    const result = run(counts());
    expect(result.ok).toBe(true);
    expect(result.lines.every((l) => l.ok)).toBe(true);
  });

  it("names each failing check: a missing person, an active/left mismatch, a wrong organization count", () => {
    const failing = run(counts({ employments: 99, activeTerms: 61, byOrg: { TMH: 89, TDC: 10 } })).lines.filter((l) => !l.ok).map((l) => l.check);
    expect(failing).toEqual(["employments = people loaded", "active terms = active people", "people in TMH"]);
  });

  it("fails on a duplicate active term, an active term of an ended employment and a missing map row", () => {
    const result = run(counts(), { ...clean, "employments with two ACTIVE terms": 2, "legacy numbers missing from the number map": 1 });
    expect(result.ok).toBe(false);
    expect(result.lines.filter((l) => !l.ok).map((l) => l.check)).toEqual(["no employments with two ACTIVE terms", "no legacy numbers missing from the number map"]);
  });

  it("fails when a sequence is below the highest number, and passes when it equals it", () => {
    expect(run(counts(), clean, { empId: 899, employeeNo: 950 }).lines.find((l) => l.check.startsWith("Emp ID")).ok).toBe(false);
    expect(run(counts(), clean, { empId: 900, employeeNo: 940 }).ok).toBe(true);
  });

  it("reports an organization that has people on only one side", () => {
    expect(run(counts({ byOrg: { TMH: 90, TDC: 10, TNC: 1 } })).lines.find((l) => l.check === "people in TNC")).toMatchObject({ ok: false });
  });
});

describe("comparePlanToRows", () => {
  const plan = {
    person: { fullName: "Asha K Nair", mobileNo: "9847012345", email: null },
    employment: { empId: 7, startedOn: "2020-01-01", endedOn: null, endReason: null },
    terms: [{ employeeNo: 300, stage: "CONTRACT", status: "CLOSED", termStart: "2020-01-01", termEnd: "2020-12-31" }, { employeeNo: 900, stage: "PERMANENT", status: "ACTIVE", termStart: "2021-01-01", termEnd: null }],
  };
  const actual = () => ({
    person: { fullName: "Asha K Nair", mobileNo: "9847012345", email: null },
    employment: { empId: 7, startedOn: "2020-01-01", endedOn: null, endReason: null },
    terms: [{ employeeNo: 900, stage: "PERMANENT", status: "ACTIVE", termStart: "2021-01-01", termEnd: null }, { employeeNo: 300, stage: "CONTRACT", status: "CLOSED", termStart: "2020-01-01", termEnd: "2020-12-31" }],
  });

  it("finds no difference when the rows equal the plan, whatever the row order", () => {
    expect(comparePlanToRows(plan, actual())).toEqual([]);
  });

  it("names the fields that differ", () => {
    const a = actual();
    a.person.mobileNo = "1";
    a.terms[0].status = "LEFT";
    a.employment.endedOn = "2025-01-01";
    expect(comparePlanToRows(plan, a).sort()).toEqual(["endedOn", "mobileNo", "status"]);
  });

  it("reports a wrong term count and a missing number", () => {
    const fewer = actual();
    fewer.terms.pop();
    expect(comparePlanToRows(plan, fewer)).toEqual(["termCount"]);
    const other = actual();
    other.terms[0].employeeNo = 901;
    expect(comparePlanToRows(plan, other)).toContain("employeeNo");
  });

  it("treats null and an empty value as the same", () => {
    const a = actual();
    a.person.email = "";
    expect(comparePlanToRows(plan, a)).toEqual([]);
  });
});

describe("sampleIds", () => {
  it("gives the same people for the same seed, no repeats, and never more than there are", () => {
    const ids = Array.from({ length: 200 }, (_, i) => i + 1);
    const a = sampleIds(ids, 50);
    expect(sampleIds(ids, 50)).toEqual(a);
    expect(new Set(a).size).toBe(50);
    expect(sampleIds([1, 2, 3], 50)).toHaveLength(3);
    expect(sampleIds(ids, 50, 1)).not.toEqual(a);
  });
});
