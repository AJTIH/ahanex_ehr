// Who must act on a stage, from its approver sources. Pure: the lookups are passed in (`deps`), so the rules are tested without a database.
//
//   approvers  [{ source, departmentId, roleId, userId }] of the stage
//   subject    { employeeUserId: number|null, departmentId: number|null }   the person the document is about and their department
//   deps       {
//     liveRows(departmentId, kind) -> [{ userId: number|null, sourceDepartmentId: number|null }]   department_approvers rows in force today
//                                     for kind 'HEAD' | 'INCHARGE' (an acting incharge is an INCHARGE row)
//     departmentHeadUser(departmentId) -> number|null    the head set on the department record (used when it has no HEAD row)
//     roleUsers(roleId) -> number[]                      active users holding the role at the campus
//     activeUser(userId) -> boolean                      the user is active at the campus
//   }
// Returns { userIds, missing }: the distinct people (the subject's own user removed) and a label for every source that found nobody.
//
// A row is a named person, or "the HEAD of another department" (Billing's head is the Accounts head): the pointer is followed ONE hop and
// only to that department's HEAD, never to a pointer again (department_approvers forbids chains).

async function headOf(departmentId, deps) {
  const rows = await deps.liveRows(departmentId, "HEAD");
  const users = [];
  for (const row of rows) if (row.userId != null) users.push(row.userId);
  if (users.length > 0) return users;
  const fallback = await deps.departmentHeadUser(departmentId);
  return fallback != null ? [fallback] : [];
}

async function peopleOfRows(rows, deps) {
  const users = [];
  for (const row of rows) {
    if (row.userId != null) users.push(row.userId);
    else if (row.sourceDepartmentId != null) users.push(...(await headOf(row.sourceDepartmentId, deps)));
  }
  return users;
}

async function headUsers(departmentId, deps) {
  const rows = await deps.liveRows(departmentId, "HEAD");
  if (rows.length === 0) {
    const fallback = await deps.departmentHeadUser(departmentId);
    return fallback != null ? [fallback] : [];
  }
  return peopleOfRows(rows, deps);
}

async function inchargeUsers(departmentId, deps) {
  return peopleOfRows(await deps.liveRows(departmentId, "INCHARGE"), deps);
}

const LABEL = {
  DEPT_HEAD: "the HoD of the employee's department",
  DEPT_INCHARGE: "an incharge of the employee's department",
  DEPT_INCHARGE_OR_HEAD: "an incharge or the HoD of the employee's department",
  NAMED_DEPT: "the HoD or incharge of the named department",
  ROLE: "a person holding the role",
  PERSON: "the named person",
};

// The people of a source who can really act: not the subject's own login, and (for a department source) with an active login.
async function usableOf(users, source, subject, deps) {
  const usable = [];
  for (const id of new Set(users.map(Number))) {
    if (subject.employeeUserId != null && id === Number(subject.employeeUserId)) continue; // nobody approves their own document
    if (source !== "PERSON" && source !== "ROLE" && !(await deps.activeUser(id))) continue; // a head who no longer has an active login cannot act
    usable.push(id);
  }
  return usable;
}

export async function resolveApprovers(approvers, subject, deps) {
  const found = new Set();
  const missing = [];
  for (const a of approvers) {
    let users = [];
    if (a.source === "DEPT_HEAD" && subject.departmentId != null) users = await headUsers(subject.departmentId, deps);
    else if (a.source === "DEPT_INCHARGE" && subject.departmentId != null) users = await inchargeUsers(subject.departmentId, deps);
    else if (a.source === "DEPT_INCHARGE_OR_HEAD" && subject.departmentId != null) {
      // The incharge when there is one who can act (an incharge who IS the employee does not count); otherwise the HoD.
      const incharges = await usableOf(await inchargeUsers(subject.departmentId, deps), "DEPT_INCHARGE", subject, deps);
      users = incharges.length > 0 ? incharges : await headUsers(subject.departmentId, deps);
    }
    else if (a.source === "NAMED_DEPT") users = [...(await headUsers(a.departmentId, deps)), ...(await inchargeUsers(a.departmentId, deps))];
    else if (a.source === "ROLE") users = await deps.roleUsers(a.roleId);
    else if (a.source === "PERSON") users = (await deps.activeUser(a.userId)) ? [a.userId] : [];

    const usable = await usableOf(users, a.source, subject, deps);
    if (usable.length === 0) missing.push(LABEL[a.source]);
    for (const id of usable) found.add(id);
  }
  return { userIds: [...found], missing };
}
