// Fixed lists and date helpers shared by the holiday validation, form, table and year selector. Not a master: the type enum of migration 0052.
export const HOLIDAY_TYPES = ["NATIONAL", "FESTIVAL", "SPECIAL"];
export const HOLIDAY_TYPE_LABELS = { NATIONAL: "National holiday", FESTIVAL: "Festival", SPECIAL: "Special holiday" };

// A holiday date lies in this range (the owner's bounds, plan Task 4).
export const MIN_HOLIDAY_DATE = "2000-01-01";
export const MAX_HOLIDAY_DATE = "2100-12-31";
export const MIN_HOLIDAY_YEAR = 2000;
export const MAX_HOLIDAY_YEAR = 2100;

// A holiday can be limited to at most this many institutions (a campus has far fewer). No rows = every institution.
export const MAX_HOLIDAY_ORGANIZATIONS = 50;

// The address of the list for a year and an optional institution filter (both live in the address, so the page is server-rendered for them).
export function holidaysHref({ year, organizationId } = {}) {
  const params = new URLSearchParams();
  if (year) params.set("year", String(year));
  if (organizationId) params.set("organizationId", String(organizationId));
  const query = params.toString();
  return `/settings/hrm/holidays${query ? `?${query}` : ""}`;
}

// The campus calendar year (Asia/Kolkata, never the server's own time zone): open-questions P3.
export const campusYear = (now = new Date()) => Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(now));

// The weekday name of a 'YYYY-MM-DD' day (a plain calendar day: no time zone is involved). Empty for anything else.
export function weekdayOf(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? ""))) return "";
  const [year, month, date] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, date)));
}

// The years offered on the list: a few years back and ahead of the campus year, plus the chosen year if it lies outside that window.
export function yearOptions(selectedYear, now = new Date()) {
  const current = campusYear(now);
  const years = new Set();
  for (let year = current - 3; year <= current + 2; year += 1) years.add(year);
  if (Number.isInteger(selectedYear)) years.add(selectedYear);
  return [...years].filter((year) => year >= MIN_HOLIDAY_YEAR && year <= MAX_HOLIDAY_YEAR).sort((a, b) => a - b);
}
