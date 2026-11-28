// Due date of a verification level: the joining date plus the number of days set on the Profile completion master.
// Dates are 'YYYY-MM-DD' text; the arithmetic is done in UTC so no time zone can shift a calendar day.
export function dueDate(joinedOn, days) {
  if (!joinedOn) return null;
  const [y, m, d] = joinedOn.split("-").map(Number);
  const due = new Date(Date.UTC(y, m - 1, d + Number(days)));
  return due.toISOString().slice(0, 10);
}

// "Overdue" only while the level is not verified yet and the due day has passed. `today` is the campus calendar day.
export function isOverdue(due, today, verified) {
  return !verified && due !== null && today > due;
}
