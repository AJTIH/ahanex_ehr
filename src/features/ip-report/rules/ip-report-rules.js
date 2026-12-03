// Pure rules of the IP reports. Percentages and averages are worked out in whole numbers (no floating point money; these are counts and minutes).

// "85.7%" of part out of whole, one decimal; "—" when there is nothing to divide by.
export function percentText(part, whole) {
  if (!whole) return "—";
  const tenths = Math.round((Number(part) * 1000) / Number(whole));
  return `${Math.floor(tenths / 10)}.${tenths % 10}%`;
}

// The average stay in days, one decimal, from the minutes of all stays and their number; "—" for none.
export function averageStayText(totalMinutes, count) {
  if (!count) return "—";
  const tenths = Math.round((Number(totalMinutes) * 10) / (Number(count) * 1440));
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

// The admission rows and the discharge rows of the department query, as one row per department with every column of the report.
//   admissions: [{ department, count }]   discharges: [{ department, count, deaths, leftEarly, minutes }]
export function mergeStatistics(admissions, discharges) {
  const rows = new Map();
  const row = (name) => rows.get(name) ?? { department: name, admissions: 0, discharges: 0, deaths: 0, leftEarly: 0, minutes: 0 };
  for (const a of admissions) rows.set(a.department, { ...row(a.department), admissions: a.count });
  for (const d of discharges) rows.set(d.department, { ...row(d.department), discharges: d.count, deaths: d.deaths, leftEarly: d.leftEarly, minutes: d.minutes });
  return [...rows.values()].sort((a, b) => a.department.localeCompare(b.department)).map(({ minutes, ...r }) => ({ ...r, averageStay: averageStayText(minutes, r.discharges) }));
}
