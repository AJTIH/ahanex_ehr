// Data scopes: which PART of the campus a user's role covers for one permission.
//
// An assignment is CAMPUS (everything), ORGANIZATION, DEPARTMENT or SELF (own records). Ordinary checks
// (hasPermission / requirePermission) mean "held with CAMPUS scope" and are unchanged; a scoped assignment only counts
// here, so it can never widen an existing check. Services of scope-aware data (departments, employees, tasks, ...) call
// resolveScope() / requireScope() and then either scopeAllows() for one record or scopeSql() for a list query - the WHERE
// clause is scoped in SQL, never filtered afterwards in JavaScript (security-standard.md section 3).
//
// Pure (no imports) except requireScope, so the helpers can be unit-tested without a database.

export const SCOPE_TYPES = ["CAMPUS", "ORGANIZATION", "DEPARTMENT", "SELF"];

const NONE = Object.freeze({ all: false, organizationIds: [], departmentIds: [], self: false });
const EVERYTHING = Object.freeze({ all: true, organizationIds: [], departmentIds: [], self: false });

// Reads the user's rights for one permission code. user.permissions (campus-wide, Map campusId -> Set) and
// user.scopedPermissions (Map code -> { organizationIds, departmentIds, self }) come from getCurrentUser().
export function resolveScope(user, code, campusId = user.activeCampusId) {
  if (campusId != null && user.permissions?.get(Number(campusId))?.has(code)) return EVERYTHING;
  const scoped = user.scopedPermissions?.get(code);
  if (!scoped) return NONE;
  return {
    all: false,
    organizationIds: [...scoped.organizationIds],
    departmentIds: [...scoped.departmentIds],
    self: Boolean(scoped.self),
  };
}

export const hasAnyScope = (scope) => scope.all || scope.self || scope.organizationIds.length > 0 || scope.departmentIds.length > 0;

// One record: { organizationId, departmentId, ownerUserId }. A record in a department of an organization the user
// covers is covered too, so give organizationId whenever it is known.
export function scopeAllows(scope, record = {}, user) {
  if (scope.all) return true;
  if (record.organizationId != null && scope.organizationIds.includes(Number(record.organizationId))) return true;
  if (record.departmentId != null && scope.departmentIds.includes(Number(record.departmentId))) return true;
  if (scope.self && record.ownerUserId != null && user && Number(record.ownerUserId) === Number(user.id)) return true;
  return false;
}

// A parameterised WHERE fragment for a list query. `columns` names the SQL columns: { organization, department, owner };
// leave out the ones the table does not have. Column names come from the calling code, never from user input.
// An empty scope gives `1 = 0` (nothing), the full scope gives `1 = 1`.
export function scopeSql(scope, columns, user) {
  if (scope.all) return { sql: "1 = 1", params: [] };
  const parts = [];
  const params = [];
  if (columns.organization && scope.organizationIds.length > 0) {
    parts.push(`${columns.organization} IN (${scope.organizationIds.map(() => "?").join(", ")})`);
    params.push(...scope.organizationIds);
  }
  if (columns.department && scope.departmentIds.length > 0) {
    parts.push(`${columns.department} IN (${scope.departmentIds.map(() => "?").join(", ")})`);
    params.push(...scope.departmentIds);
  }
  if (columns.owner && scope.self && user) {
    parts.push(`${columns.owner} = ?`);
    params.push(Number(user.id));
  }
  return parts.length > 0 ? { sql: `(${parts.join(" OR ")})`, params } : { sql: "1 = 0", params: [] };
}

// Folds assignment rows { code, scope_type, scope_id } into the two permission structures getCurrentUser() exposes.
// campusWide: Map(campusId -> Set(code)); scoped: Map(code -> { organizationIds:Set, departmentIds:Set, self }).
export function buildPermissionMaps(rows) {
  const campusWide = new Map();
  const scoped = new Map();
  for (const row of rows) {
    const type = row.scope_type ?? "CAMPUS";
    if (type === "CAMPUS") {
      const campusId = Number(row.campus_id);
      if (!campusWide.has(campusId)) campusWide.set(campusId, new Set());
      campusWide.get(campusId).add(row.code);
      continue;
    }
    if (!scoped.has(row.code)) scoped.set(row.code, { organizationIds: new Set(), departmentIds: new Set(), self: false });
    const entry = scoped.get(row.code);
    if (type === "ORGANIZATION") entry.organizationIds.add(Number(row.scope_id));
    else if (type === "DEPARTMENT") entry.departmentIds.add(Number(row.scope_id));
    else if (type === "SELF") entry.self = true;
  }
  return { campusWide, scoped };
}
