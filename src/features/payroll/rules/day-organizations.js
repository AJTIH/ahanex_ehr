// Whose calendar governs a day of a payroll line (owner decision 2026-11-26: the calendar is PER ORGANIZATION). Pure: no I/O, no imports.
// A person who moves to another organization in a month has ONE line (design-hr-payroll-by-department 4.3), but each day of it is read with the holidays and
// the attendance rules of the organization the person was in ON THAT DAY. Example: Rani works in the Hospital until 11 Oct and in the College from 12 Oct, and
// the College pays her whole October: 5 Oct is the Hospital's holiday for her, and 20 Oct follows the College's rules.
// The day's organization is the organization of the assignment in force that day; when two assignments overlap on a day, the one that started last wins, then
// the higher assignment id (the same order rules/paying-department.payingAssignment uses to pick the paying assignment).
// Dates are 'YYYY-MM-DD' text, so they compare as strings.

const later = (a, b) => a.from > b.from || (a.from === b.from && Number(a.assignmentId) > Number(b.assignmentId));

// The organization of one day, or null when no span covers it. `spans`: [{ assignmentId, organizationId, from, to }] (inclusive days).
export function organizationOfDay(spans, date) {
  let best = null;
  for (const span of spans ?? []) {
    if (date < span.from || date > span.to) continue;
    if (!best || later(span, best)) best = span;
  }
  return best ? best.organizationId : null;
}

// Map date -> organization for each of `dates` that a span covers (a day no span covers is left out).
export function organizationsOfDays(spans, dates) {
  const owners = new Map();
  for (const date of dates) {
    const organizationId = organizationOfDay(spans, date);
    if (organizationId !== null && organizationId !== undefined) owners.set(date, organizationId);
  }
  return owners;
}

// One entry per organization that owns at least one of the days: { organizationId, startedOn, endedOn } = its first and its last day (the range the attendance
// month view is read for). A person who goes back to an organization later has one range that also covers the other organization's days in between; only the
// days an organization owns are ever taken from its read. Ordered by first day.
export function organizationRanges(owners) {
  const ranges = new Map();
  for (const [date, organizationId] of owners) {
    const known = ranges.get(organizationId);
    if (!known) ranges.set(organizationId, { organizationId, startedOn: date, endedOn: date });
    else {
      if (date < known.startedOn) known.startedOn = date;
      if (date > known.endedOn) known.endedOn = date;
    }
  }
  return [...ranges.values()].sort((a, b) => (a.startedOn < b.startedOn ? -1 : a.startedOn > b.startedOn ? 1 : a.organizationId - b.organizationId));
}
