import "server-only";
import { errors } from "@/lib/errors";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { monthNavigation, readEmployeeMonth, readTeamDayRows, readTeamSummaries, resolveMonth } from "@/features/attendance/services/attendanceMonthReader";

// The team list and the employee view that BOTH Team attendance (heads of department) and the Attendance report (HR) are built on. This file does no
// authorization of its own: the caller decides which departments the actor may see and passes them in as `visible`; every list and every detail is then
// limited, in SQL, to employments assigned during the month to one of those departments, and an id outside them answers "not found".
//
//   visible = { campusId, ordered, topIds, withOrganizations }
//     ordered            the departments the actor may see, depth-first ([{ id, name, organizationId, organizationName, depth, headed }], see arrange())
//     topIds             Set of the department ids "All departments" means when child departments are switched off (the headed ones, or the top level)
//     withOrganizations  true: the result lists the organizations (an organization picker is shown) and an organization may be chosen
import { MAX_SHEET_PEOPLE, SHEET_CHUNK, SHEET_PAGE_SIZE } from "@/features/attendance/constants/attendance-constants";

const PAGE_SIZE = 20;

// The visible departments as a depth-first list: parents before children, children indented by `depth`. `markedIds` are flagged `headed` (the departments the
// actor is the head of; unused for HR). A department whose parent is not visible is a top-level one here.
export function arrange(tree, markedIds = new Set()) {
  const ids = new Set(tree.map((d) => d.id));
  const children = new Map();
  for (const d of tree) {
    const key = d.parentId !== null && ids.has(d.parentId) ? d.parentId : null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(d);
  }
  const ordered = [];
  const seen = new Set();
  const walk = (parent, depth) => {
    for (const d of children.get(parent) ?? []) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      ordered.push({ id: d.id, name: d.name, organizationId: d.organizationId, organizationName: d.organizationName, depth, headed: markedIds.has(d.id) });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return ordered;
}

// Every id in `ordered` at or below `rootId` (the depth-first list makes a subtree a contiguous run).
export function subtreeIds(ordered, rootId) {
  const at = ordered.findIndex((d) => d.id === rootId);
  if (at < 0) return [];
  const out = [ordered[at].id];
  for (let i = at + 1; i < ordered.length && ordered[i].depth > ordered[at].depth; i++) out.push(ordered[i].id);
  return out;
}

export const organizationsOf = (ordered) => {
  const seen = new Map();
  for (const d of ordered) if (!seen.has(d.organizationId)) seen.set(d.organizationId, { id: d.organizationId, name: d.organizationName });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
};

// The departments a query selects out of the visible ones, and what was chosen. query: { organizationId, departmentId, includeChildren (default true), q, page }.
// An organization or department outside the visible set answers "not found" (nothing can be probed). Shared by the team list and the leave follow-up screens.
// -> { departmentIds, organizationId, departmentId, includeChildren, q, page }
export function selectDepartments(visible, query) {
  const { ordered, topIds } = visible;
  const includeChildren = query.includeChildren !== false;
  const q = String(query.q ?? "").trim().slice(0, 60);
  const page = Number.isInteger(query.page) && query.page >= 1 ? Math.min(query.page, 10_000) : 1;

  let pool = ordered;
  let organizationId = null;
  if (query.organizationId !== undefined && query.organizationId !== null) {
    organizationId = Number(query.organizationId);
    pool = ordered.filter((d) => d.organizationId === organizationId);
    if (!visible.withOrganizations || pool.length === 0) throw errors.notFound("Organization not found.");
  }

  let departmentIds;
  let departmentId = null;
  if (query.departmentId !== undefined && query.departmentId !== null) {
    departmentId = Number(query.departmentId);
    if (!pool.some((d) => d.id === departmentId)) throw errors.notFound("Department not found.");
    departmentIds = includeChildren ? subtreeIds(pool, departmentId) : [departmentId];
  } else {
    departmentIds = includeChildren ? pool.map((d) => d.id) : pool.filter((d) => topIds.has(d.id)).map((d) => d.id);
  }
  return { departmentIds, organizationId, departmentId, includeChildren, q, page };
}

// query: { organizationId, departmentId, includeChildren (default true), q, page }; monthText: 'YYYY-MM' (blank = this month).
export async function listTeam(visible, query, monthText, nowMs) {
  const { bounds, current } = resolveMonth(monthText, nowMs);
  const { campusId, ordered } = visible;
  const { departmentIds, organizationId, departmentId, includeChildren, q, page } = selectDepartments(visible, query);

  const { rows: people, total } = await teamRepository.listPeople(campusId, departmentIds, bounds.first, bounds.last, { search: q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  const summaries = await readTeamSummaries({ campusId, people, bounds, nowMs });
  return {
    state: "OK",
    month: bounds.month,
    current,
    ...monthNavigation(bounds.month, current),
    organizations: visible.withOrganizations ? organizationsOf(ordered) : [],
    departments: ordered,
    selected: { organizationId, departmentId, includeChildren, q },
    people: people.map((person) => ({ employmentId: person.employmentId, empNo: person.empNo, fullName: person.fullName, departmentName: person.departmentName, summary: summaries.get(person.employmentId) ?? null })),
    page: { page, pageSize: PAGE_SIZE, total },
  };
}

// One employee's month on the sheet. The employment must be assigned, during the month, to one of the visible departments.
export async function getEmployee(visible, employmentId, monthText, nowMs) {
  const { bounds, current } = resolveMonth(monthText, nowMs);
  const id = Number(employmentId);
  if (!Number.isInteger(id) || id < 1) throw errors.notFound("Employee not found.");
  const { campusId, ordered } = visible;
  const { rows } = await teamRepository.listPeople(campusId, ordered.map((d) => d.id), bounds.first, bounds.last, { employmentId: id, limit: 1 });
  const header = rows[0];
  if (!header) throw errors.notFound("Employee not found.");
  const month = await readEmployeeMonth({ campusId, header, bounds, nowMs });
  return {
    state: "OK",
    month: bounds.month,
    current,
    employee: { empNo: header.empNo, fullName: header.fullName, departmentName: header.departmentName },
    ...monthNavigation(bounds.month, current),
    ...month,
  };
}

// The Attendance sheet: the month's day codes of the chosen people (the grid of the HR report). `all: false` is one screen page of SHEET_PAGE_SIZE people;
// `all: true` is the whole selection for an Excel / PDF file, refused (before any day is read) when it holds more than MAX_SHEET_PEOPLE people. The day rows
// are read a chunk of SHEET_CHUNK people at a time through readTeamDayRows (a few reads per chunk, never one per person).
// -> { state, month, current, ...navigation, organizations, departments, selected, days, people: [{ employmentId, empNo, fullName, departmentName, month: { rows, summary } | null }], page }
export async function listSheet(visible, query, monthText, nowMs, { all = false } = {}) {
  const { bounds, current } = resolveMonth(monthText, nowMs);
  const { campusId, ordered } = visible;
  const { departmentIds, organizationId, departmentId, includeChildren, q, page } = selectDepartments(visible, query);

  const window = all ? { limit: MAX_SHEET_PEOPLE + 1, offset: 0 } : { limit: SHEET_PAGE_SIZE, offset: (page - 1) * SHEET_PAGE_SIZE };
  const { rows: people, total } = await teamRepository.listPeople(campusId, departmentIds, bounds.first, bounds.last, { search: q, ...window, maxLimit: MAX_SHEET_PEOPLE + 1 });
  if (all && (total > MAX_SHEET_PEOPLE || people.length > MAX_SHEET_PEOPLE)) {
    throw errors.validation(`Too many employees for one sheet (${total}). Choose an organization or a department.`);
  }

  const months = new Map();
  for (let i = 0; i < people.length; i += SHEET_CHUNK) {
    const chunk = people.slice(i, i + SHEET_CHUNK);
    for (const [id, month] of await readTeamDayRows({ campusId, people: chunk, bounds, nowMs })) months.set(id, month);
  }
  return {
    state: "OK",
    month: bounds.month,
    current,
    ...monthNavigation(bounds.month, current),
    organizations: visible.withOrganizations ? organizationsOf(ordered) : [],
    departments: ordered,
    selected: { organizationId, departmentId, includeChildren, q },
    days: bounds.days,
    people: people.map((person) => ({ employmentId: person.employmentId, empNo: person.empNo, fullName: person.fullName, departmentName: person.departmentName, month: months.get(person.employmentId) ?? null })),
    page: { page: all ? 1 : page, pageSize: all ? Math.max(people.length, 1) : SHEET_PAGE_SIZE, total },
  };
}
