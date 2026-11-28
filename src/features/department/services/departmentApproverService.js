import "server-only";
import { hasPermission, requireScope } from "@/lib/auth/authorization";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/department/repositories/departmentApproverRepository";
import { departmentApproverSchema, endApproverSchema } from "@/features/department/validations/department-approver-validation";

// Department approvers (owner decision OQ14, migration 0055): dated HEAD / INCHARGE rows of a department - a named person, or
// "the HEAD of another department" (one hop). The approval engine reads them (engine/resolvers.js): the row in force ->
// departments.head_user_id (HEAD only) -> the PARENT / NEAREST walk. Rights: the department's own View / Edit rights with their data
// scope (DEPARTMENT.VIEW / DEPARTMENT.EDIT); naming a person also needs USER.VIEW (as for the department head). Every change is
// audited in its transaction; rows are ended or switched off, never deleted.
//
// Rules: only one HEAD in force at a time (periods may not overlap); several INCHARGE rows may, but not the same person twice in an
// overlapping period; a pointer never points at the department itself, nor at a department whose own HEAD is a pointer (no
// chains), and a department that others point at cannot get a HEAD pointer itself (no chains, so no loops).

const notFound = () => new AppError("Department not found.", { code: "DEPARTMENT_NOT_FOUND", status: 404 });
const approverNotFound = () => new AppError("Approver row not found.", { code: "DEPARTMENT_NOT_FOUND", status: 404 });
const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const KIND = { HEAD: "head", INCHARGE: "incharge" };
const recordOf = (d) => ({ organizationId: d.organization_id, departmentId: d.id });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry, summary: String(entry.summary).slice(0, 255) }, conn);
}

// The state of a row on `day`: in force, starts later, ended, or switched off.
export function approverState(row, day = campusToday()) {
  if (!Number(row.is_active)) return "OFF";
  if (row.effective_from > day) return "FUTURE";
  if (row.effective_to != null && row.effective_to < day) return "ENDED";
  return "IN_FORCE";
}

async function loadDepartment(actor, departmentId, code) {
  const scope = await requireScope(actor, code);
  const department = await repo.getDepartmentBrief(departmentId);
  if (!department || Number(department.campus_id) !== Number(actor.activeCampusId)) throw notFound();
  if (!scopeAllows(scope, recordOf(department), actor)) throw errors.forbidden();
  return department;
}

export const departmentApproverService = {
  // The Approvers section of a department: every row with its state, and what the Add dialog needs.
  async list(actor, departmentId) {
    const department = await loadDepartment(actor, departmentId, "DEPARTMENT.VIEW");
    const day = campusToday();
    const [rows, departments, people] = await Promise.all([
      repo.listForDepartment(Number(department.id)),
      repo.listCampusDepartments(actor.activeCampusId),
      hasPermission(actor, "USER.VIEW") ? repo.listPeople() : [],
    ]);
    // Edit right whose scope covers this department (the screen offers the buttons; the service checks again).
    const canManage = scopeAllows(resolveScope(actor, "DEPARTMENT.EDIT"), recordOf(department), actor);
    return {
      department: { id: Number(department.id), name: department.name },
      today: day,
      rows: rows.map((r) => ({ ...r, state: approverState(r, day) })),
      departments: departments.filter((d) => Number(d.id) !== Number(department.id)).map((d) => ({ id: Number(d.id), name: `${d.name} · ${d.organization_name}` })),
      people: people.map((u) => ({ id: Number(u.id), name: u.display_name, username: u.username, employeeNo: u.employee_no == null ? null : String(u.employee_no) })),
      canManage,
      canChoosePeople: hasPermission(actor, "USER.VIEW"),
    };
  },

  async add(actor, departmentId, input) {
    const data = departmentApproverSchema.parse(input);
    const department = await loadDepartment(actor, departmentId, "DEPARTMENT.EDIT");
    if (data.target === "PERSON" && !hasPermission(actor, "USER.VIEW")) throw errors.forbidden("You cannot name a person without the right to view users.");
    return withTransaction(async (conn) => {
      // A pointer locks both departments, in id order (no deadlock between two changes of the same pair).
      const lockIds = data.target === "DEPARTMENT" && data.sourceDepartmentId != null && Number(data.sourceDepartmentId) !== Number(department.id) ? [Number(department.id), Number(data.sourceDepartmentId)] : [Number(department.id)];
      const lockedRows = lockIds.length > 1 ? await repo.lockDepartments(lockIds, conn) : [await repo.lockDepartment(Number(department.id), conn)];
      const locked = lockedRows.find((d) => d && Number(d.id) === Number(department.id));
      if (!locked || !Number(locked.is_active)) throw errors.conflict("The department is inactive.");
      let whoText;
      if (data.target === "PERSON") {
        const user = await repo.getUser(data.userId, conn, actor.activeCampusId);
        if (!user || user.status !== "ACTIVE" || !Number(user.at_campus)) throw errors.validation("Choose an active person of this campus.", { userId: ["Choose an active person of this campus."] });
        whoText = user.display_name;
        if (data.kind === "INCHARGE" && (await repo.countOverlapping({ departmentId: Number(department.id), kind: "INCHARGE", from: data.effectiveFrom, to: data.effectiveTo, userId: data.userId }, conn)) > 0) {
          throw errors.conflict(`${user.display_name} is already an incharge of ${department.name} in that period.`);
        }
      } else {
        if (Number(data.sourceDepartmentId) === Number(department.id)) throw errors.validation("A department cannot point at itself.", { sourceDepartmentId: ["Choose another department."] });
        const source = await repo.getDepartmentBrief(data.sourceDepartmentId, conn);
        if (!source || Number(source.campus_id) !== Number(actor.activeCampusId) || !Number(source.is_active)) throw errors.validation("Choose an active department of this campus.", { sourceDepartmentId: ["Choose an active department of this campus."] });
        const day = campusToday();
        // One hop only: no chain (the other department's head is itself "the head of a third department"), so no loop either.
        if ((await repo.countHeadPointersOf(Number(source.id), day, conn)) > 0) throw errors.conflict(`${source.name}'s head is itself "the head of another department". Point at that department directly (one step only).`);
        if (data.kind === "HEAD" && (await repo.countPointersTo(Number(department.id), day, conn)) > 0) throw errors.conflict(`Other departments use the head of ${department.name}; it cannot point at another department's head itself (one step only).`);
        whoText = `head of ${source.name}`;
      }
      if (data.kind === "HEAD" && (await repo.countOverlapping({ departmentId: Number(department.id), kind: "HEAD", from: data.effectiveFrom, to: data.effectiveTo }, conn)) > 0) {
        throw errors.conflict(`${department.name} already has a head in that period. End that row first (one head at a time).`);
      }
      const id = await repo.insertApprover({ departmentId: Number(department.id), kind: data.kind, userId: data.userId, sourceDepartmentId: data.sourceDepartmentId, effectiveFrom: data.effectiveFrom, effectiveTo: data.effectiveTo, note: data.note, userIdBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "DEPARTMENT_APPROVER_ADDED",
        entityType: "department_approvers",
        entityId: id,
        summary: `Department ${department.name}: ${KIND[data.kind]} = ${whoText} from ${data.effectiveFrom}${data.effectiveTo ? ` to ${data.effectiveTo}` : ""}`,
        newValues: { departmentId: Number(department.id), kind: data.kind, userId: data.userId, sourceDepartmentId: data.sourceDepartmentId, effectiveFrom: data.effectiveFrom, effectiveTo: data.effectiveTo },
      });
      return { id };
    });
  },

  // Ends a row on a given last day (never before it started). Only ends an open row or shortens an ended one (an ended row is
  // never re-opened by moving its end later: add a new row instead), and never so that it overlaps another row in force (one head
  // at a time; the same incharge not twice). History is kept.
  async end(actor, departmentId, approverId, input) {
    const { effectiveTo } = endApproverSchema.parse(input);
    const department = await loadDepartment(actor, departmentId, "DEPARTMENT.EDIT");
    return withTransaction(async (conn) => {
      await repo.lockDepartment(Number(department.id), conn);
      const row = await repo.getApprover(approverId, conn);
      if (!row || Number(row.department_id) !== Number(department.id)) throw approverNotFound();
      if (!Number(row.is_active)) throw errors.conflict("This row is switched off.");
      if (effectiveTo < row.effective_from) throw errors.validation("The last day cannot be before the start date.", { effectiveTo: ["The last day cannot be before the start date."] });
      if (row.effective_to != null && effectiveTo > row.effective_to) throw errors.conflict(`This row already ends on ${row.effective_to}; it can only end earlier. Add a new row to extend it.`);
      const overlap = await repo.countOverlapping({ departmentId: Number(department.id), kind: row.approver_kind, from: row.effective_from, to: effectiveTo, userId: row.approver_kind === "INCHARGE" ? row.user_id : null, exceptId: Number(row.id) }, conn);
      if (overlap > 0 && (row.approver_kind === "HEAD" || row.user_id != null)) throw errors.conflict(row.approver_kind === "HEAD" ? "Another head row falls in that period (one head at a time)." : "This person is already an incharge in that period.");
      await repo.endApprover(Number(row.id), effectiveTo, actor.id, conn);
      await audit(actor, conn, { eventType: "DEPARTMENT_APPROVER_ENDED", entityType: "department_approvers", entityId: Number(row.id), summary: `Department ${department.name}: ${KIND[row.approver_kind]} row ended on ${effectiveTo}`, oldValues: { effectiveTo: row.effective_to }, newValues: { effectiveTo } });
      return { ok: true };
    });
  },

  // Switches off a row entered by mistake (it no longer counts for any date). History is kept.
  async switchOff(actor, departmentId, approverId) {
    const department = await loadDepartment(actor, departmentId, "DEPARTMENT.EDIT");
    return withTransaction(async (conn) => {
      await repo.lockDepartment(Number(department.id), conn);
      const row = await repo.getApprover(approverId, conn);
      if (!row || Number(row.department_id) !== Number(department.id)) throw approverNotFound();
      if (!Number(row.is_active)) return { ok: true };
      await repo.switchOffApprover(Number(row.id), actor.id, conn);
      await audit(actor, conn, { eventType: "DEPARTMENT_APPROVER_OFF", entityType: "department_approvers", entityId: Number(row.id), summary: `Department ${department.name}: ${KIND[row.approver_kind]} row switched off` });
      return { ok: true };
    });
  },
};
