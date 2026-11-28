import { describe, expect, it } from "vitest";
import { leaveListHref, leaveListInputFromQuery, yearsOff } from "@/features/leave-application/lib/leave-list-query";

describe("leaveListHref", () => {
  it("is the bare path when nothing differs from the default (the current year is not written)", () => {
    expect(leaveListHref("/hr/leave/applications", { year: 2027 }, 2027)).toBe("/hr/leave/applications");
    expect(leaveListHref("/hr/leave/applications", {}, 2027)).toBe("/hr/leave/applications");
  });

  it("writes only the filters that are set, under the names the page reads", () => {
    const href = leaveListHref("/x", { status: "PENDING", year: 2026, month: 11, leaveTypeId: 4, departmentId: 3, includeChildren: true, flag: "LATE", overdue: true, q: "  45 " }, 2027, 3);
    const params = new URL(href, "http://x").searchParams;
    expect(Object.fromEntries(params)).toEqual({ status: "PENDING", year: "2026", month: "11", type: "4", department: "3", flag: "LATE", overdue: "1", q: "45", page: "3" });
  });

  it("writes children=0 only when a department is chosen and its child departments are switched off", () => {
    expect(new URL(leaveListHref("/x", { departmentId: 3, includeChildren: false }, 2027), "http://x").searchParams.get("children")).toBe("0");
    expect(new URL(leaveListHref("/x", { includeChildren: false }, 2027), "http://x").searchParams.has("children")).toBe(false);
  });

  it("leaves page 1 out", () => {
    expect(leaveListHref("/x", { status: "APPROVED" }, 2027, 1)).toBe("/x?status=APPROVED");
  });
});

describe("leaveListInputFromQuery", () => {
  it("reads each filter from the address, the first value when a name is repeated, and children on unless children=0", () => {
    expect(leaveListInputFromQuery({ status: ["PENDING", "APPROVED"], type: "4", department: "3", month: "11", flag: "LATE", overdue: "1", q: " Anil ", page: "2" })).toEqual({
      status: "PENDING", year: undefined, month: "11", leaveTypeId: "4", departmentId: "3", includeChildren: true, flag: "LATE", overdue: "1", q: "Anil", page: "2",
    });
    expect(leaveListInputFromQuery({ children: "0" }).includeChildren).toBe(false);
  });

  it("keeps a search to 60 characters and tolerates an empty address", () => {
    expect(leaveListInputFromQuery({ q: "x".repeat(80) }).q).toHaveLength(60);
    expect(leaveListInputFromQuery()).toMatchObject({ includeChildren: true, q: "" });
  });
});

describe("the year in the address", () => {
  it("All years is written as year=all and no year number beside it", () => {
    expect(new URL(leaveListHref("/x", { allYears: true, year: 2026 }, 2027), "http://x").searchParams.get("year")).toBe("all");
  });

  it("under Overdue only a chosen year is written even when it is the current one (the server applies a year only if one is chosen there)", () => {
    expect(leaveListHref("/x", { overdue: true, year: 2027 }, 2027)).toBe("/x?year=2027&overdue=1");
    expect(leaveListHref("/x", { overdue: true }, 2027)).toBe("/x?overdue=1");
    expect(leaveListHref("/x", { year: 2027 }, 2027)).toBe("/x");
  });

  it("yearsOff: All years, or Overdue only with no year chosen; never otherwise", () => {
    expect(yearsOff({ allYears: true })).toBe(true);
    expect(yearsOff({ overdue: true })).toBe(true);
    expect(yearsOff({ overdue: true, year: 2026 })).toBe(false);
    expect(yearsOff({})).toBe(false);
    expect(yearsOff({ year: 2026 })).toBe(false);
  });
});
