import { addDays, compareIso } from "@/features/leave-balance/rules/dates";
import { daysToTenths, openingBalanceSchema } from "@/features/leave-balance/validations/leave-ledger-validation";

// Which opening-balance entries may be saved, for the bulk screen and for an Excel file alike (doc/plan/design-hrm-leave-opening-balances-bulk.md).
// Pure: no database, no clock. The caller passes what it read (employees, what each category allows, what is already recorded) and gets three lists:
// valid (to save), skipped (already recorded) and problems (a message a clerk can act on). A blank or 0 days entry is "nothing to save" and is in no list.

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealDate(text) {
  const match = ISO.exec(String(text ?? ""));
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

// The day before credits start: the default date of the balance.
export const defaultAsOn = (accrualStartDate) => addDays(accrualStartDate, -1);

// A message when the date of the balance may not be used, else null. It must be a real date before the accrual start date.
export function checkAsOn(asOn, accrualStartDate) {
  if (!isRealDate(asOn)) return "Enter a valid date of the balance.";
  if (asOn < "2000-01-01" || asOn > "2100-12-31") return "The date of the balance must be between 2000 and 2100.";
  if (compareIso(asOn, accrualStartDate) >= 0) return `The date of the balance must be before ${accrualStartDate}.`;
  return null;
}

const NOTHING = /^0(\.0)?$/;
const tenthsText = (tenths) => (tenths / 10).toFixed(1);

export function planOpeningRows({ asOn, accrualStartDate, entries, employees, allowed, limits = new Map(), existing = new Set() }) {
  const valid = [];
  const skipped = [];
  const problems = [];
  const dateMessage = checkAsOn(asOn, accrualStartDate);
  const seen = new Set();

  for (const entry of entries) {
    const text = String(entry.days ?? "").trim();
    if (text === "" || NOTHING.test(text)) continue; // nothing to save
    const empText = String(entry.empNo ?? "").trim();
    const problem = (code, message) => problems.push({ rowNo: entry.rowNo, empNo: empText, leaveTypeCode: entry.leaveTypeCode, code, message });

    if (dateMessage) {
      problem("BAD_DATE", dateMessage);
      continue;
    }
    const employee = /^\d{1,12}$/.test(empText) ? employees.get(Number(empText)) : null;
    if (!employee) {
      problem("UNKNOWN_EMP_NO", `Emp No ${empText || "(blank)"} was not found.`);
      continue;
    }
    if (!allowed.get(employee.categoryId)?.has(entry.leaveTypeId)) {
      problem("TYPE_NOT_ALLOWED", `${entry.leaveTypeCode} is not allowed for this employee's category.`);
      continue;
    }
    if (!openingBalanceSchema.shape.days.safeParse(text).success) {
      problem("BAD_DAYS", `${entry.leaveTypeCode}: enter days more than 0 with at most one decimal (for example 2.5).`);
      continue;
    }
    const key = `${employee.employmentId}:${entry.leaveTypeId}`;
    if (seen.has(key)) {
      problem("DUPLICATE", `Emp No ${empText} appears more than once for ${entry.leaveTypeCode}.`);
      continue;
    }
    seen.add(key);
    if (existing.has(key)) {
      skipped.push({ rowNo: entry.rowNo, empNo: Number(empText), leaveTypeId: entry.leaveTypeId, reason: "ALREADY_RECORDED" });
      continue;
    }
    const tenths = daysToTenths(text);
    const limit = limits.get(`${employee.categoryId}:${entry.leaveTypeId}`);
    valid.push({
      rowNo: entry.rowNo,
      empNo: Number(empText),
      employmentId: employee.employmentId,
      leaveTypeId: entry.leaveTypeId,
      days: tenthsText(tenths),
      warning: limit != null && tenths > limit ? `Above the maximum of ${tenthsText(limit)} days.` : null,
    });
  }
  return { valid, skipped, problems };
}
