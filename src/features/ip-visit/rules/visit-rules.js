// Pure rules of the visit screen: the admission's visit lines by clinic day, and the count and fee per doctor and visit type. No database, no framework.
import { fromPaise, toPaise } from "../../ip-room-rent/rules/rent-rules.js";

// The clinic's date (Asia/Kolkata, +05:30) of an instant.
export const clinicDate = (instant) => new Date(new Date(instant).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);

// [{ date, lines }], newest day first and newest visit first inside a day. Cancelled lines stay in their day.
export function visitsByDay(lines) {
  const days = new Map();
  for (const line of [...lines].sort((a, b) => b.performedAt.localeCompare(a.performedAt) || b.id - a.id)) {
    const date = clinicDate(line.performedAt);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(line);
  }
  return [...days].map(([date, items]) => ({ date, lines: items }));
}

// [{ doctorId, doctorName, type, count, total }] over the lines that stand, by doctor then type. The total is the net fee.
export function visitSummary(lines) {
  const rows = new Map();
  for (const line of lines) {
    if (line.status !== "ACTIVE") continue;
    const key = `${line.doctorId}|${line.procedureName}`;
    const row = rows.get(key) ?? { doctorId: line.doctorId, doctorName: line.doctorName ?? "", type: line.procedureName, count: 0, paise: 0 };
    row.count += 1;
    row.paise += toPaise(line.netAmount);
    rows.set(key, row);
  }
  return [...rows.values()]
    .sort((a, b) => a.doctorName.localeCompare(b.doctorName) || a.type.localeCompare(b.type))
    .map(({ paise, ...row }) => ({ ...row, total: fromPaise(paise) }));
}
