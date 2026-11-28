// The paying department of a term in a month (design-hr-payroll-by-department 4.3). Pure: no I/O, no imports.
// A person has one payslip line per month, in the run of the department of their effective-dated assignment on the LAST day they are employed in
// that month. The SQL form is payrollPayingDepartment.payingDepartmentSql; the two must always agree (payroll-paying-department integration test).
// Dates are 'YYYY-MM-DD' text, so they compare as strings.

const minOf = (list) => list.filter(Boolean).reduce((a, b) => (b < a ? b : a));

// The last day the term is employed in the month: the earliest of the month's last day, the leaving day, the term end when the term is no longer
// ACTIVE, and the employment's end; nulls ignored. Exactly the `to` of payrollCalcService.termWindow (the day the calculation counts last).
// The result can fall before bounds.first (the person left before the month): then no assignment overlaps and the paying assignment is null.
export function lastEmployedDay(term, bounds) {
  return minOf([bounds.last, term.leftOn, term.status !== "ACTIVE" ? term.termEnd : null, term.endedOn]);
}

// The paying assignment: among the assignments overlapping [bounds.first, lastDay], the one with the latest `from`, then the highest assignmentId.
// `from` / `to` are the assignment's effective_from / effective_to (`to` null = still current). -> the assignment, or null when none overlaps
// (including when lastDay is before bounds.first: the person is not employed on any day of the month).
export function payingAssignment(assignments, bounds, lastDay) {
  if (!lastDay || lastDay < bounds.first) return null;
  let best = null;
  for (const a of assignments ?? []) {
    if (a.from > lastDay || (a.to != null && a.to < bounds.first)) continue;
    if (!best || a.from > best.from || (a.from === best.from && Number(a.assignmentId) > Number(best.assignmentId))) best = a;
  }
  return best;
}
