import { describe, expect, it } from "vitest";
import { termWindowParams, termWindowSql } from "@/features/payroll/repositories/payrollPayingDepartment";

// The SQL form of "the term and its employment overlap the month" (payrollCalcService.termWindow), now ONE fragment that the run, the pre-check and the
// department list all embed (it used to be copied into four queries). These tests pin its text, its placeholders and their order.
const BOUNDS = { first: "2026-10-01", last: "2026-10-31" };

describe("termWindowSql / termWindowParams", () => {
  it("states the rule once: the term starts by the last day and has not left or ended before the first day; the employment likewise", () => {
    expect(termWindowSql("e", "m")).toBe(
      "e.term_start <= ? AND (e.left_on IS NULL OR e.left_on >= ?) AND (e.status = 'ACTIVE' OR e.term_end IS NULL OR e.term_end >= ?)\n" +
        "    AND m.started_on <= ? AND COALESCE(m.ended_on, CAST('9999-12-31' AS DATE)) >= ?",
    );
  });

  it("has exactly as many placeholders as params, in the order last, first, first, last, first", () => {
    const params = termWindowParams(BOUNDS);
    expect(params).toEqual(["2026-10-31", "2026-10-01", "2026-10-01", "2026-10-31", "2026-10-01"]);
    expect((termWindowSql("e", "m").match(/\?/g) ?? []).length).toBe(params.length);
  });

  it("uses the aliases it is given on every column (so it nests under any query) and refuses an alias that is not a plain identifier", () => {
    const sql = termWindowSql("pt", "pm");
    expect(sql).not.toMatch(/\be\./);
    expect(sql).not.toMatch(/\bm\./);
    expect((sql.match(/\bpt\./g) ?? []).length).toBe(6); // term_start, left_on x2, status, term_end x2
    expect((sql.match(/\bpm\./g) ?? []).length).toBe(2); // started_on, ended_on
    for (const bad of ["e; DROP TABLE x", "1e", "", null, undefined, "a b", "pda"]) {
      expect(() => termWindowSql(bad, "m")).toThrow("Invalid SQL alias.");
      expect(() => termWindowSql("e", bad)).toThrow("Invalid SQL alias.");
    }
  });
});
