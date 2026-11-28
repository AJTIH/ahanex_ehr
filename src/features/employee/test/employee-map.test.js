import { describe, expect, it } from "vitest";
import { categoryRule, cleanEmail, cleanMobile, endReasonFor } from "@/features/employee/import/employee-map";

describe("categoryRule", () => {
  it("maps the legacy categories to the policy categories", () => {
    const stage = (id, hasContractRecord = false) => categoryRule(id, { hasContractRecord }).stage;
    expect([1, 12].map((id) => stage(id))).toEqual(["PERMANENT", "PERMANENT"]);
    expect([2, 3, 7].map((id) => stage(id))).toEqual(["CONTRACT", "CONTRACT", "CONTRACT"]);
    expect(stage(5)).toBe("NATS");
    expect([6, 10].map((id) => stage(id))).toEqual(["TRAINEE", "TRAINEE"]);
  });

  it("turns a probation category into Contract when the person has a contract record, otherwise Permanent, and flags it", () => {
    for (const id of [4, 8, 9]) {
      expect(categoryRule(id, { hasContractRecord: true })).toMatchObject({ stage: "CONTRACT", inferred: "probation_stage_inferred" });
      expect(categoryRule(id, { hasContractRecord: false })).toMatchObject({ stage: "PERMANENT", inferred: "probation_stage_inferred" });
    }
  });

  it("names the CHAMS category and says whether a new joiner serves probation", () => {
    expect(categoryRule(2)).toMatchObject({ categoryName: "Contract", probationApplies: true });
    expect(categoryRule(1)).toMatchObject({ categoryName: "Permanent", probationApplies: true });
    expect(categoryRule(5)).toMatchObject({ categoryName: "Apprentice - NATS", probationApplies: false });
    expect(categoryRule(6)).toMatchObject({ categoryName: "Trainee", probationApplies: false });
  });

  it("does not import consultants and reports an unknown category", () => {
    expect(categoryRule(11)).toEqual({ excluded: true, reason: "consultancy" });
    expect(categoryRule(99)).toMatchObject({ excluded: true, unknown: true });
    expect(categoryRule(null)).toMatchObject({ excluded: true, unknown: true });
  });
});

describe("endReasonFor", () => {
  it("lets unauthorised absence win, then resignation, then retirement, else OTHER", () => {
    expect(endReasonFor({ resignStatus: 1, unauthorisedAbsent: true })).toBe("ABSCONDED");
    expect(endReasonFor({ resignStatus: 1, unauthorisedAbsent: false })).toBe("RESIGNED");
    expect(endReasonFor({ resignStatus: 0, retirementDate: "2026-05-01", endDate: "2026-05-01" })).toBe("RETIRED");
    expect(endReasonFor({ resignStatus: 0, retirementDate: "2026-06-01", endDate: "2026-05-01" })).toBe("OTHER");
    expect(endReasonFor({})).toBe("OTHER");
  });
});

describe("cleanMobile and cleanEmail", () => {
  it("keeps a valid mobile and drops an invalid one", () => {
    expect(cleanMobile("98470 12345")).toBe("98470 12345");
    expect(cleanMobile("  +91  98470 12345 ")).toBe("+91 98470 12345");
    expect(cleanMobile("9847012345")).toBe("9847012345");
    for (const bad of ["123", "98470x2345", "", null, undefined, "   ", "+++98470123", "1".repeat(21)]) expect(cleanMobile(bad), String(bad)).toBeNull();
  });

  it("keeps a valid e-mail (lower case, trimmed) and drops an invalid one", () => {
    expect(cleanEmail(" Asha@Example.COM ")).toBe("asha@example.com");
    for (const bad of ["a@", "no-at-sign", "a b@c.com", "", null, "@x.com", `${"a".repeat(200)}@x.com`]) expect(cleanEmail(bad), String(bad)).toBeNull();
  });
});
