import { describe, expect, it } from "vitest";
import { assertSelectOnly } from "@/features/hr-master/import/sql-guard";
import { ACTIVITY_SOURCES, ALL_EMPLOYEE_QUERIES, activitySql, cleanDay } from "@/features/employee/import/employee-queries";

describe("employee extraction SQL", () => {
  it("every statement the extraction can run passes the SELECT-only guard", () => {
    expect(ALL_EMPLOYEE_QUERIES.length).toBe(4 + ACTIVITY_SOURCES.length);
    for (const sql of ALL_EMPLOYEE_QUERIES) expect(() => assertSelectOnly(sql), sql.slice(0, 60)).not.toThrow();
  });

  it("identifiers come only from the fixed list, and an unsafe one is refused", () => {
    expect(activitySql({ table: "punch_master", date: "duty_day" })).toContain("`punch_master`");
    expect(() => activitySql({ table: "x; DROP TABLE y", date: "d" })).toThrow(/Unsafe identifier/);
    expect(() => activitySql({ table: "t", date: "d`; --" })).toThrow(/Unsafe identifier/);
  });

  it("the guard still refuses a write if one were ever built", () => {
    expect(() => assertSelectOnly("UPDATE hrm_emp_master SET em_status = 0")).toThrow(/Refused/);
  });

  it("treats legacy zero dates and nonsense years as no date", () => {
    expect(cleanDay("2026-11-21")).toBe("2026-11-21");
    for (const bad of [null, undefined, "", "0000-00-00", "1899-12-31", "21-11-2026", 5]) expect(cleanDay(bad), String(bad)).toBeNull();
  });
});
