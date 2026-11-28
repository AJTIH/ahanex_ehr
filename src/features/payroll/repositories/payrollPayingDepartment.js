import "server-only";

// SQL text only (no I/O): the paying department of a term in a month (design-hr-payroll-by-department 4.3), the SQL form of
// rules/paying-department.js. Every query that selects "terms paid by department D in month M" embeds this one fragment, e.g.
//   `... FROM employees e JOIN employments m ON m.id = e.employment_id WHERE ${payingDepartmentSql("e", "m")} = ?`
//   params: [...payingDepartmentParams(bounds), departmentId]
//
//   last employed day  LEAST(month's last day, leaving day, term end when not ACTIVE, employment end); every nullable operand is COALESCEd to
//                      FOREVER because LEAST returns NULL on a NULL argument (= rules lastEmployedDay = payrollCalcService.termWindow().to).
//   overlap            GREATEST(effective_from, first) <= last employed day (the assignment starts by then AND the person is employed on some
//                      day of the month) AND COALESCE(effective_to, FOREVER) >= first.
//   choice             ORDER BY effective_from DESC, id DESC LIMIT 1 (= rules payingAssignment). NULL when no assignment overlaps.
//
// Placeholders, in order: first (GREATEST), last (LEAST), first (effective_to). Only `?` placeholders, no fixed dates other than FOREVER.
const FOREVER = "CAST('9999-12-31' AS DATE)";
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function alias(name) {
  // `pda` is the fragment's own alias (not `a`, which the enclosing queries already use for employment_assignments).
  if (typeof name !== "string" || !IDENTIFIER.test(name) || name === "pda") throw new Error("Invalid SQL alias.");
  return name;
}

// termAlias: an `employees` row; employmentAlias: its `employments` row (as payrollRunRepository's EMPLOYEES_FROM joins them).
export function payingDepartmentSql(termAlias, employmentAlias) {
  const e = alias(termAlias);
  const m = alias(employmentAlias);
  const lastDay = `LEAST(CAST(? AS DATE), COALESCE(${e}.left_on, ${FOREVER}), IF(${e}.status = 'ACTIVE', ${FOREVER}, COALESCE(${e}.term_end, ${FOREVER})), COALESCE(${m}.ended_on, ${FOREVER}))`;
  return `(SELECT pda.department_id FROM employment_assignments pda
     WHERE pda.employee_id = ${e}.id
       AND GREATEST(pda.effective_from, CAST(? AS DATE)) <= ${lastDay}
       AND COALESCE(pda.effective_to, ${FOREVER}) >= CAST(? AS DATE)
     ORDER BY pda.effective_from DESC, pda.id DESC LIMIT 1)`;
}

// The TERM WINDOW: the term (an `employees` row) and its employment overlap the month [first, last], i.e. the person is employed on at least one day of it.
// The one copy of this rule in SQL (the pure rule is payrollCalcService.termWindow; the paying department of the term is payingDepartmentSql above). Every query
// that selects the terms of a month embeds it, so the run, the pre-check and the department list cannot drift apart.
//   term        starts by the last day, has not left before the first day, and (when no longer ACTIVE) has not ended before it.
//   employment  started by the last day and has not ended before the first day.
// Placeholders, in order: last, first, first (the term), last, first (the employment) = termWindowParams.
export function termWindowSql(termAlias, employmentAlias) {
  const e = alias(termAlias);
  const m = alias(employmentAlias);
  return `${e}.term_start <= ? AND (${e}.left_on IS NULL OR ${e}.left_on >= ?) AND (${e}.status = 'ACTIVE' OR ${e}.term_end IS NULL OR ${e}.term_end >= ?)
    AND ${m}.started_on <= ? AND COALESCE(${m}.ended_on, ${FOREVER}) >= ?`;
}

export function termWindowParams({ first, last }) {
  return [last, first, first, last, first];
}

// The placeholder values of payingDepartmentSql, in the order the fragment uses them. `first` / `last` are 'YYYY-MM-DD' (rules/month.monthBoundsOf).
export function payingDepartmentParams({ first, last }) {
  return [first, last, first];
}
