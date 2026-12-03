// Builds the `actor` object that getCurrentUser() returns, for service and authorization tests.
// `permissions` are the codes held at `campusId`; `elsewhere` adds codes held at another campus.
export const CAMPUS_ID = 1;
export const OTHER_CAMPUS_ID = 2;

// `scoped` gives rights held for only part of the campus: { "TASK.VIEW": { organizationIds: [3], departmentIds: [], self: false } }.
export function makeActor({ id = 10, permissions = [], campusId = CAMPUS_ID, elsewhere = [], mustChangePassword = false, scoped = {}, sensitiveAccess = false, campusWideRoleCodes = [], docUnlocked = true } = {}) {
  const map = new Map([[campusId, new Set(permissions)]]);
  if (elsewhere.length) map.set(OTHER_CAMPUS_ID, new Set(elsewhere));
  const scopedPermissions = new Map(
    Object.entries(scoped).map(([code, s]) => [
      code,
      { organizationIds: new Set(s.organizationIds ?? []), departmentIds: new Set(s.departmentIds ?? []), self: Boolean(s.self) },
    ]),
  );
  return {
    id,
    sessionId: 500 + id,
    username: `user${id}`,
    displayName: `User ${id}`,
    mustChangePassword,
    campuses: [{ id: campusId, code: "TMC", name: "Travancore Medicity Campus" }],
    activeCampusId: campusId,
    permissions: map,
    scopedPermissions,
    sensitiveAccess,
    campusWideRoleCodes,
    // Test actors are past the Document one-time-code gate unless a test says otherwise.
    docUnlocked,
  };
}

// A fake transaction runner: hands the callback a marker connection so tests can check that every
// write and the audit row used the same transaction.
export const TX = { tx: true };
export const fakeWithTransaction = async (callback) => callback(TX);

// The same actor with more rights at the campus: for an operation that needs two rights (for example a download needs the view right as well as the export
// right). The right under test is NOT added, so the "refuses without it" cases still mean what they say.
export function grantAlso(actor, codes) {
  if (!actor) return actor;
  const permissions = new Map(actor.permissions);
  permissions.set(actor.activeCampusId, new Set([...(permissions.get(actor.activeCampusId) ?? []), ...codes]));
  return { ...actor, permissions };
}
