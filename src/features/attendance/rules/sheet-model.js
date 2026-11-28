import { HR_CODE_LABEL } from "@/features/attendance/constants/attendance-rule-constants";
import { monthLabel } from "@/features/roster/constants/roster-text";
import { ABSENT_CODES, HALF_LOP_CODES, OFF_CODES, sheetTotals } from "@/features/attendance/rules/sheet-totals";

// ONE shape for the Attendance sheet on screen, in Excel and in the PDF, so the three can never disagree. Pure.
export const TOTAL_COLUMNS = Object.freeze([
  { key: "P", label: "P" },
  { key: "HD", label: "HD" },
  { key: "OFF", label: "OFF" },
  { key: "H", label: "H" },
  { key: "HP", label: "HP" },
  { key: "LV", label: "LV" },
  { key: "A", label: "A" },
  { key: "ESI", label: "ESI" },
  { key: "calcDays", label: "Calc. Days" },
  { key: "days", label: "Days" },
]);

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekdayOf = (date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

// The tone of a day code: none (normal), danger, warn, off, leave.
export function toneOfCode(code, isLeave = false) {
  if (isLeave) return "leave";
  if (ABSENT_CODES.includes(code) || code === "MP") return "danger";
  if (code === "LC" || code === "HP" || HALF_LOP_CODES.includes(code)) return "warn";
  if (OFF_CODES.includes(code) || code === "H") return "off";
  return "none";
}

// data: { month: 'YYYY-MM', days: ['YYYY-MM-DD'], people: [{ empNo, fullName, departmentName, month: { rows } | null }] }; header: { scopeText, generatedAtText }.
export function buildSheetModel(data, { scopeText = "", generatedAtText = "" } = {}) {
  const days = data.days;
  const used = new Set();
  const labels = new Map();
  const rows = data.people.map((person) => {
    const byDate = new Map((person.month?.rows ?? []).map((row) => [row.date, row]));
    const cells = days.map((date) => {
      const row = byDate.get(date);
      if (!row || !row.statusCode) return { code: "", tone: "none" };
      used.add(row.statusCode);
      if (row.codeLabel) labels.set(row.statusCode, row.codeLabel);
      return { code: row.statusCode, tone: toneOfCode(row.statusCode, Boolean(row.leave)) };
    });
    return { empNo: person.empNo, fullName: person.fullName, departmentName: person.departmentName ?? "", cells, totals: person.month ? sheetTotals(person.month.rows, days.length) : null };
  });
  const legend = [...used].sort().map((code) => ({ code, label: HR_CODE_LABEL[code] ?? labels.get(code) ?? code }));
  return {
    title: "Attendance sheet",
    subtitle: scopeText,
    generatedAtText,
    month: data.month,
    monthLabel: monthLabel(`${data.month}-01`),
    dayColumns: days.map((date) => ({ date, day: Number(date.slice(8, 10)), weekday: weekdayOf(date) })),
    totalColumns: TOTAL_COLUMNS,
    rows,
    legend,
  };
}
