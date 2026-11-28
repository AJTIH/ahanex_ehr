// The address (URL) of the Applications list for a chosen set of filters. Pure, so the filters, the pager and the page share one spelling of the query. Only
// what differs from the default is written: the current year, "children included" and "no filter" never appear. No server code: client components import it.
//
//   v = { status, year, allYears, month, leaveTypeId, departmentId, includeChildren, flag, overdue, q }
// The year: "all" when All years was chosen; otherwise written when it is not the current year, or when "Overdue only" is on (there the year is applied only if it was
// chosen, so a chosen current year must be written too).
export function leaveListHref(pathname, v, currentYear, page = 1) {
  const query = new URLSearchParams();
  if (v.status) query.set("status", v.status);
  if (v.allYears) query.set("year", "all");
  else if (v.year && (Number(v.year) !== Number(currentYear) || v.overdue)) query.set("year", String(v.year));
  if (v.month) query.set("month", String(v.month));
  if (v.leaveTypeId) query.set("type", String(v.leaveTypeId));
  if (v.departmentId) {
    query.set("department", String(v.departmentId));
    if (v.includeChildren === false) query.set("children", "0");
  }
  if (v.flag) query.set("flag", v.flag);
  if (v.overdue) query.set("overdue", "1");
  const q = String(v.q ?? "").trim();
  if (q) query.set("q", q);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `${pathname}?${text}` : pathname;
}

// Whether the list ignores the year: All years was chosen, or Overdue only is on and no year was chosen (the server applies the same rule).
export const yearsOff = (selected) => Boolean(selected.allYears || (selected.overdue && selected.year === undefined));

// The service's input for the list, from the page's address (`query` = the page's searchParams, each value a string or a list of strings). A bad value is left for
// the service to refuse; the page then falls back to the plain list.
const first = (value) => (Array.isArray(value) ? value[0] : value);
export function leaveListInputFromQuery(query = {}) {
  return {
    status: first(query.status),
    year: first(query.year),
    month: first(query.month),
    leaveTypeId: first(query.type),
    departmentId: first(query.department),
    includeChildren: first(query.children) !== "0",
    flag: first(query.flag),
    overdue: first(query.overdue),
    q: String(first(query.q) ?? "").trim().slice(0, 60),
    page: first(query.page),
  };
}
