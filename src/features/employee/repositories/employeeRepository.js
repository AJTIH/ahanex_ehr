import "server-only";
import { db } from "@/lib/db/mysql";
import { PAGE_SIZE, pageWindow } from "@/lib/pagination";

// DATE columns are read as 'YYYY-MM-DD' text, so no time zone can shift a calendar date.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

const COLUMNS = `e.id, e.campus_id, e.person_id, e.employment_id, em.emp_id, e.organization_id, o.name AS organization_name, e.employee_no,
       e.employment_category_id, c.name AS category_name, c.stage, e.staff_group_id, sg.name AS staff_group_name,
       ${DAY("e.term_start")} AS term_start, ${DAY("e.term_end")} AS term_end, e.closed_reason,
       ${DAY("e.joined_on")} AS joined_on, e.status, ${DAY("e.left_on")} AS left_on,
       p.full_name, p.mobile_no, p.email,
       (SELECT u.username FROM users u WHERE u.person_id = e.person_id LIMIT 1) AS login_username,
       a.id AS assignment_id, a.department_id, d.name AS department_name, a.designation_id, g.name AS designation_name,
       ${DAY("a.effective_from")} AS effective_from,
       (SELECT pd.id FROM person_documents pd WHERE pd.person_id = e.person_id AND pd.is_photo = 1 AND pd.is_active = 1 ORDER BY pd.id DESC LIMIT 1) AS photo_document_id`;

// The newest assignment is joined: the open one for an active employee, the last closed one for someone who has left.
const FROM = `FROM employees e
       JOIN persons p ON p.id = e.person_id
       JOIN organizations o ON o.id = e.organization_id
       JOIN employments em ON em.id = e.employment_id
       JOIN employment_categories c ON c.id = e.employment_category_id
       LEFT JOIN staff_groups sg ON sg.id = e.staff_group_id
       LEFT JOIN employment_assignments a ON a.id = (
         SELECT x.id FROM employment_assignments x WHERE x.employee_id = e.id ORDER BY (x.effective_to IS NULL) DESC, x.effective_from DESC, x.id DESC LIMIT 1)
       LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN designations g ON g.id = a.designation_id`;

// Builds the WHERE of the list. `scope` is { sql, params } from scopeSql(); the filters are already validated values.
function listWhere(campusId, scope, filters) {
  const parts = ["e.campus_id = ?", scope.sql];
  const params = [campusId, ...scope.params];
  if (filters.organizationId) {
    parts.push("e.organization_id = ?");
    params.push(filters.organizationId);
  }
  if (filters.departmentId) {
    parts.push("a.department_id = ?");
    params.push(filters.departmentId);
  }
  if (filters.status) {
    parts.push("e.status = ?");
    params.push(filters.status);
  }
  if (filters.stage) {
    parts.push("c.stage = ?");
    params.push(filters.stage);
  }
  if (filters.q) {
    parts.push("(e.employee_no LIKE ? OR p.full_name LIKE ?)");
    const like = `%${filters.q.replace(/[\\%_]/g, "\\$&")}%`;
    params.push(like, like);
  }
  return { sql: parts.join(" AND "), params };
}

// The columns the list may be sorted by (a fixed whitelist: the sort key from the URL is never put into SQL itself).
export const SORT_COLUMNS = {
  employeeNo: "e.employee_no",
  name: "p.full_name",
  stage: "c.stage",
  organization: "o.name",
  department: "d.name",
  designation: "g.name",
  status: "e.status",
};

export async function listEmployees(campusId, scope, filters, page, pageSize = PAGE_SIZE, sort = null, conn = db) {
  const where = listWhere(campusId, scope, filters);
  const { limit, offset } = pageWindow(page, pageSize);
  const column = sort && Object.hasOwn(SORT_COLUMNS, sort.key) ? SORT_COLUMNS[sort.key] : null;
  const order = column ? `${column} ${sort.dir === "desc" ? "DESC" : "ASC"}, p.full_name, e.id` : "e.id DESC"; // default: the last entry first
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE ${where.sql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, where.params);
  return rows;
}

export async function countEmployees(campusId, scope, filters, conn = db) {
  const where = listWhere(campusId, scope, filters);
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE ${where.sql}`, where.params);
  return Number(row.n);
}

export async function getEmployee(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE e.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findByNumber(campusId, employeeNo, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM employees WHERE campus_id = ? AND employee_no = ? LIMIT 1", [campusId, employeeNo]);
  return rows[0] ?? null;
}

// Every assignment of one employee, newest first.
export async function listAssignments(employeeId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, o.name AS organization_name, d.name AS department_name, g.name AS designation_name,
            ${DAY("a.effective_from")} AS effective_from, ${DAY("a.effective_to")} AS effective_to
       FROM employment_assignments a
       JOIN organizations o ON o.id = a.organization_id
       JOIN departments d ON d.id = a.department_id
       JOIN designations g ON g.id = a.designation_id
      WHERE a.employee_id = ?
      ORDER BY (a.effective_to IS NULL) DESC, a.effective_from DESC, a.id DESC
      LIMIT 200`,
    [employeeId],
  );
  return rows;
}

export async function insertPerson(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO persons (campus_id, full_name, mobile_no, email, created_by) VALUES (?, ?, ?, ?, ?)", [
    d.campusId,
    d.fullName,
    d.mobileNo ?? null,
    d.email ?? null,
    d.createdBy,
  ]);
  return result.insertId;
}

export async function updatePerson(id, d, conn = db) {
  await conn.execute("UPDATE persons SET full_name = ?, mobile_no = ?, email = ?, updated_by = ? WHERE id = ?", [d.fullName, d.mobileNo ?? null, d.email ?? null, d.updatedBy, id]);
}

// A term is created by employmentService (it issues the numbers). Here only what an edit may change: the joining date, the
// staff group and the CURRENT organization (a transfer). Status and the leaving date change only through
// employmentService.endEmployment, never by a plain update.
export async function updateEmployee(id, d, conn = db) {
  await conn.execute("UPDATE employees SET joined_on = ?, organization_id = ?, staff_group_id = ?, updated_by = ? WHERE id = ?", [
    d.joinedOn ?? null,
    d.organizationId,
    d.staffGroupId ?? null,
    d.updatedBy,
    id,
  ]);
}

export async function getPerson(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, full_name, mobile_no, email FROM persons WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// The contact columns of a person, read as a CURRENT read with the row locked (inside a transaction), so the caller decides on what is committed now.
export async function getPersonForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, mobile_no, email FROM persons WHERE id = ? FOR UPDATE", [id]);
  return rows[0] ?? null;
}

export async function getStaffGroup(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, name, is_active FROM staff_groups WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function listStaffGroups(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, name FROM staff_groups WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT 500", [campusId]);
  return rows;
}

// People who worked here before and are not employed now, for the "worked here before" choice on the add form:
// the Emp No and stage of their latest term, so HR can see which rule applies.
export async function searchFormerPersons(campusId, q, conn = db) {
  const like = `%${String(q ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  const [rows] = await conn.execute(
    `SELECT p.id AS person_id, p.full_name, t.employee_no, DATE_FORMAT(m.ended_on, '%Y-%m-%d') AS ended_on, c.stage AS last_stage
       FROM persons p
       JOIN employments m ON m.id = (SELECT x.id FROM employments x WHERE x.person_id = p.id ORDER BY x.started_on DESC, x.id DESC LIMIT 1)
       JOIN employees t ON t.id = (SELECT y.id FROM employees y WHERE y.employment_id = m.id ORDER BY y.term_start DESC, y.id DESC LIMIT 1)
       JOIN employment_categories c ON c.id = t.employment_category_id
      WHERE p.campus_id = ? AND m.ended_on IS NOT NULL AND (p.full_name LIKE ? OR t.employee_no LIKE ?)
      ORDER BY p.full_name
      LIMIT 20`,
    [campusId, like, like],
  );
  return rows;
}

export async function insertAssignment(d, conn = db) {
  // The organization defaults to the term's current organization (a transfer passes the new one).
  const [result] = await conn.execute(
    `INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, created_by)
     SELECT ?, COALESCE(?, e.organization_id), ?, ?, ?, ? FROM employees e WHERE e.id = ?`,
    [d.employeeId, d.organizationId ?? null, d.departmentId, d.designationId, d.effectiveFrom, d.createdBy, d.employeeId],
  );
  return result.insertId;
}

// Ends the open assignment of an employee on the given day. The row itself is kept as history.
export async function closeOpenAssignment(employeeId, effectiveTo, conn = db) {
  await conn.execute("UPDATE employment_assignments SET effective_to = ? WHERE employee_id = ? AND effective_to IS NULL", [effectiveTo, employeeId]);
}

export async function getOrganization(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, name, is_active FROM organizations WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getDepartment(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, organization_id, name, is_active FROM departments WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getDesignation(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, organization_id, name, is_active FROM designations WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// Choice lists for the form and the filters: the active rows of the campus.
export async function listOrganizations(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY id", [campusId]);
  return rows;
}

export async function listDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.organization_id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.name LIMIT 2000",
    [campusId],
  );
  return rows;
}

export async function listDesignations(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT g.id, g.organization_id, g.name FROM designations g JOIN organizations o ON o.id = g.organization_id WHERE o.campus_id = ? AND g.is_active = 1 ORDER BY g.name LIMIT 2000",
    [campusId],
  );
  return rows;
}

// For other modules that show the people they named: number, name, department and status of the given employees.
export async function listByIds(campusId, ids, conn = db) {
  if (ids.length === 0) return [];
  const [rows] = await conn.execute(
    // employment_active: the term was renewed or converted (CLOSED) but the same employment goes on with a newer ACTIVE term, so a
    // record that still names the old term (a document custodian) is not naming someone who left.
    `SELECT e.id, e.employee_no, e.status, p.full_name, d.name AS department_name,
            EXISTS (SELECT 1 FROM employees n WHERE n.employment_id = e.employment_id AND n.status = 'ACTIVE') AS employment_active
       FROM employees e
       JOIN persons p ON p.id = e.person_id
       LEFT JOIN employment_assignments a ON a.employee_id = e.id AND a.effective_to IS NULL
       LEFT JOIN departments d ON d.id = a.department_id
      WHERE e.campus_id = ? AND e.id IN (${ids.map(() => "?").join(", ")})`,
    [campusId, ...ids],
  );
  return rows;
}

// For other modules that need to name a person (a document custodian): active employees matching a search, a few at a time.
export async function searchActive(campusId, q, conn = db) {
  const like = `%${String(q ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  const [rows] = await conn.execute(
    `SELECT e.id, e.employee_no, p.full_name, d.name AS department_name
       FROM employees e
       JOIN persons p ON p.id = e.person_id
       LEFT JOIN employment_assignments a ON a.employee_id = e.id AND a.effective_to IS NULL
       LEFT JOIN departments d ON d.id = a.department_id
      WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND (e.employee_no LIKE ? OR p.full_name LIKE ?)
      ORDER BY p.full_name
      LIMIT 20`,
    [campusId, like, like],
  );
  return rows;
}

// ACTIVE terms that end on or before `cutoff` (a term without an end never appears), soonest first. `scope` is { sql, params }.
// The search and filters of the two "due" lists, as an extra " AND ..." tail. `endColumn` is the date column the list is about
// (the term end or the probation end); `overdueBefore` (today) keeps only the ones already over. Values are validated by the service.
function dueFilterSql(filters, endColumn) {
  const parts = [];
  const params = [];
  if (filters.organizationId) {
    parts.push("e.organization_id = ?");
    params.push(filters.organizationId);
  }
  if (filters.departmentId) {
    parts.push("a.department_id = ?");
    params.push(filters.departmentId);
  }
  if (filters.stage) {
    parts.push("c.stage = ?");
    params.push(filters.stage);
  }
  if (filters.overdueBefore) {
    parts.push(`${endColumn} < ?`);
    params.push(filters.overdueBefore);
  }
  if (filters.q) {
    parts.push("(e.employee_no LIKE ? OR p.full_name LIKE ?)");
    const like = `%${filters.q.replace(/[\\%_]/g, "\\$&")}%`;
    params.push(like, like);
  }
  return { sql: parts.length ? ` AND ${parts.join(" AND ")}` : "", params };
}

export async function listRenewals(campusId, scope, cutoff, page, pageSize = PAGE_SIZE, filters = {}, conn = db) {
  const { limit, offset } = pageWindow(page, pageSize);
  const f = dueFilterSql(filters, "e.term_end");
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE e.campus_id = ? AND ${scope.sql} AND e.status = 'ACTIVE' AND e.term_end IS NOT NULL AND e.term_end <= ?${f.sql} ORDER BY e.term_end, e.id LIMIT ${limit} OFFSET ${offset}`,
    [campusId, ...scope.params, cutoff, ...f.params],
  );
  return rows;
}

export async function countRenewals(campusId, scope, cutoff, filters = {}, conn = db) {
  const f = dueFilterSql(filters, "e.term_end");
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE e.campus_id = ? AND ${scope.sql} AND e.status = 'ACTIVE' AND e.term_end IS NOT NULL AND e.term_end <= ?${f.sql}`, [campusId, ...scope.params, cutoff, ...f.params]);
  return Number(row.n);
}

// Open probations (not confirmed yet) of ACTIVE terms that end on or before `cutoff` (so also the overdue ones), soonest end first.
// ends_on is the stored column of employee_probations (start + base days + extensions - 1).
const PROBATION_DUE_FROM = `${FROM} JOIN employee_probations pr ON pr.employee_id = e.id`;
const PROBATION_DUE_WHERE = "e.campus_id = ? AND e.status = 'ACTIVE' AND pr.confirmed_on IS NULL AND pr.ends_on <= ?";

export async function listProbationsDue(campusId, scope, cutoff, page, pageSize = PAGE_SIZE, filters = {}, conn = db) {
  const { limit, offset } = pageWindow(page, pageSize);
  const f = dueFilterSql(filters, "pr.ends_on");
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS}, ${DAY("pr.started_on")} AS probation_started_on, ${DAY("pr.ends_on")} AS probation_ends_on, pr.extension_days
       ${PROBATION_DUE_FROM} WHERE ${scope.sql} AND ${PROBATION_DUE_WHERE}${f.sql} ORDER BY pr.ends_on, e.id LIMIT ${limit} OFFSET ${offset}`,
    [...scope.params, campusId, cutoff, ...f.params],
  );
  return rows;
}

export async function countProbationsDue(campusId, scope, cutoff, filters = {}, conn = db) {
  const f = dueFilterSql(filters, "pr.ends_on");
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n ${PROBATION_DUE_FROM} WHERE ${scope.sql} AND ${PROBATION_DUE_WHERE}${f.sql}`, [...scope.params, campusId, cutoff, ...f.params]);
  return Number(row.n);
}

// Active localities of the campus whose name contains `q`, with the district / state / nation above each. At most 20, name order.
export async function searchLocalities(campusId, q, conn = db) {
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const [rows] = await conn.execute(
    `SELECT l.id, l.name, l.pincode, d.name AS district, s.name AS state, n.name AS nation
       FROM localities l
       JOIN districts d ON d.id = l.district_id
       JOIN states s ON s.id = d.state_id
       JOIN nationalities n ON n.id = s.nationality_id
      WHERE l.campus_id = ? AND l.is_active = 1 AND d.is_active = 1 AND s.is_active = 1 AND l.name LIKE ?
      ORDER BY l.name
      LIMIT 20`,
    [campusId, like],
  );
  return rows;
}
