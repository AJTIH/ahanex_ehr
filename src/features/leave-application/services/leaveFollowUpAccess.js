import "server-only";
import { resolveScope } from "@/lib/auth/scope";
import { errors } from "@/lib/errors";
import { istParts } from "@/features/attendance/rules/month-view";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { arrange } from "@/features/attendance/services/teamAttendanceCore";

// Who may see which departments on the leave follow-up screens (the Not applied list and the department leave calendar): the SAME two sources as the attendance
// screens, decided in this one place.
//   HR   - holds HR.LEAVE.VIEW with a data scope that covers departments (campus-wide, an organization, or a department and the ones below it).
//   HEAD - recognised automatically from the head records (a live HEAD row of department_approvers, or departments.head_user_id), with their child departments;
//          no right is involved (owner decision, as for Team attendance).
// Someone who is both gets the HR view (the wider one). A holder of the right with only a SELF scope (an ordinary employee) is not HR here: they are treated as
// a head if they head a department, otherwise refused. This file only says WHICH departments are visible; the callers limit every list to them in SQL and answer
// "not found" for an id outside them (the same shape teamAttendanceCore takes).
//
//   -> { mode: 'HR' | 'HEAD', campusId, ordered, topIds, withOrganizations }     or FORBIDDEN
const VIEW = "HR.LEAVE.VIEW";

const coversDepartments = (scope) => scope.all || scope.organizationIds.length > 0 || scope.departmentIds.length > 0;

export const leaveFollowUpAccess = {
  async visibleFor(actor, { nowMs = Date.now() } = {}) {
    if (!actor || actor.activeCampusId == null) throw errors.forbidden();
    const campusId = Number(actor.activeCampusId);

    const scope = resolveScope(actor, VIEW, campusId);
    if (coversDepartments(scope)) {
      const ordered = arrange(await teamRepository.listScopedDepartments(campusId, scope));
      if (ordered.length > 0) return { mode: "HR", campusId, ordered, topIds: new Set(ordered.filter((d) => d.depth === 0).map((d) => d.id)), withOrganizations: true };
    }

    const headed = await teamRepository.headedDepartmentIds(Number(actor.id), campusId, istParts(nowMs).date);
    if (headed.length === 0) throw errors.forbidden();
    const headedSet = new Set(headed);
    const ordered = arrange(await teamRepository.listDepartmentTree(campusId, headed), headedSet);
    if (ordered.length === 0) throw errors.forbidden();
    return { mode: "HEAD", campusId, ordered, topIds: headedSet, withOrganizations: false };
  },
};
