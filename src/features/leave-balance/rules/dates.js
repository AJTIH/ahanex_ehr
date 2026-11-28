// Pure date helpers for the leave credit rules. Every date is a calendar day as "YYYY-MM-DD" text; the maths runs in UTC
// (Date.UTC and getUTC*), so the machine's time zone can never shift a day. No I/O, no clock.
const MS_DAY = 86_400_000;

const parts = (iso) => iso.split("-").map(Number);
const toMs = (iso) => {
  const [y, m, d] = parts(iso);
  return Date.UTC(y, m - 1, d);
};
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const lastDayOf = (year, monthIndex) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

export function addDays(iso, n) {
  return toIso(toMs(iso) + n * MS_DAY);
}

// `n` calendar months after `anchorIso`, always computed from the anchor (never step by step) and clamped to the last
// day of the target month: ("2027-01-31", 1) -> "2027-02-28", ("2027-01-31", 2) -> "2027-03-31". `n` may be negative.
export function addMonths(anchorIso, n) {
  const [y, m, d] = parts(anchorIso);
  const total = m - 1 + n;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  return toIso(Date.UTC(year, month, Math.min(d, lastDayOf(year, month))));
}

export function compareIso(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// Whole months completed from `fromIso` up to and including `toIso`. A month is complete on its anniversary day, and the
// anniversary of a 29th-31st is clamped to the month end (31 Jan to 28 Feb is 1 month). Never negative.
export function completedMonths(fromIso, toIso_) {
  if (compareIso(toIso_, fromIso) <= 0) return 0;
  const [fy, fm] = parts(fromIso);
  const [ty, tm] = parts(toIso_);
  let months = (ty - fy) * 12 + (tm - fm);
  while (months > 0 && compareIso(addMonths(fromIso, months), toIso_) > 0) months -= 1;
  return Math.max(months, 0);
}

// The first common year-end on or after `iso`. `mmdd` is "MM-DD"; a day past the end of that month is clamped, so "02-28"
// (and "02-29") mean the last day of February in every year.
export function commonYearEndOn(iso, mmdd) {
  const [month, day] = mmdd.split("-").map(Number);
  const yearEnd = (year) => {
    const last = lastDayOf(year, month - 1);
    const clamped = month === 2 && day >= 28 ? last : Math.min(day, last);
    return toIso(Date.UTC(year, month - 1, clamped));
  };
  const year = parts(iso)[0];
  const candidate = yearEnd(year);
  return compareIso(candidate, iso) >= 0 ? candidate : yearEnd(year + 1);
}
