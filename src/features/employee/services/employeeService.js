import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { resolveScope, scopeAllows, scopeSql } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { parsePage, parsePageSize } from "@/lib/pagination";
import { auditService } from "@/services/auditService";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { employmentService } from "@/features/employee/services/employmentService";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { addDays, campusToday, dayBefore, termEnd as termEndOf, nextStageOptions, renewalDaysLeft } from "@/features/employee/rules/termRules";
import { checkJoiningDate } from "@/features/employee/rules/joiningDate";
import { hrMasterService } from "@/features/hr-master/services/hrMasterService";
import { scheduledTermService } from "@/features/employee/services/scheduledTermService";
import { profileService } from "@/features/profile/services/profileService";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { STAGES } from "@/features/employment-category/constants/stages";
import { assertRangeOpenForDepartment, assertRangeOpenForEmployee, throughToday } from "@/features/payroll/services/payrollLockGuard";
import { changeDesignationSchema, createEmployeeSchema, dueFilterSchema, employeeFilterSchema, issueTermSchema, renewalRequestSchema, updateEmployeeSchema } from "@/features/employee/validations/employee-validation";

const notFound = () => new AppError("Employee not found.", { code: "EMPLOYEE_NOT_FOUND", status: 404 });
const SCOPE_COLUMNS = { organization: "e.organization_id", department: "a.department_id" };

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// The payroll month lock for an edit (design-hr-payroll-by-department 4.6: department change and joining date): a department change (an organization change is
// one too) decides which department pays the person, so it is checked from its date on (to today, as the change stays in force) for the department that pays
// them now and for the one they join; a moved joining date adds or removes the days between the old and the new date. Designation changes and contact
// details do not feed pay and are not checked. Called inside the edit's transaction before its first write.
async function assertPayrollOpenForUpdate(conn, id, { before, employee, data, orgChanged, deptChanged, newFrom }) {
  if ((orgChanged || deptChanged) && newFrom) {
    await assertRangeOpenForEmployee(conn, id, newFrom, throughToday(newFrom)); // the department that pays them now
    await assertRangeOpenForDepartment(conn, data.departmentId, newFrom, throughToday(newFrom)); // the department they join
  }
  const oldJoined = employee.joined_on ?? null;
  if (data.joinedOn && data.joinedOn !== oldJoined) {
    const [from, to] = oldJoined ? (oldJoined < data.joinedOn ? [oldJoined, dayBefore(data.joinedOn)] : [data.joinedOn, dayBefore(oldJoined)]) : [data.joinedOn, data.joinedOn];
    // The days added (or removed) belong to the term's FIRST assignment, the one that starts on the old joining date and that moveAssignmentStart moves:
    // its department, read in this transaction, not the current one (a person who joined Nursing and moved to ICU gets her extra days in Nursing). Days
    // before the old joining date have no assignment yet, so that department is checked as well as the assigned days (per employee). No assignment starts
    // on the old joining date (a renewal term, or a term that did not start on it): nothing is moved, and the current department is checked as before.
    // No department at all: refused (fail closed: the lock cannot be checked).
    const first = oldJoined ? await employmentRepository.listAssignmentDepartmentsStartingOn(id, oldJoined, conn) : [];
    const departmentIds = Array.isArray(first) && first.length > 0 ? first : before.departmentId != null ? [before.departmentId] : [];
    if (departmentIds.length === 0) throw errors.conflict("This employee has no department, so the joining date cannot be checked against payroll. Set the department first.");
    for (const departmentId of departmentIds) await assertRangeOpenForDepartment(conn, departmentId, from, to);
    await assertRangeOpenForEmployee(conn, id, from, to);
  }
}

// An employee of another campus does not exist as far as this user is concerned.
const inCampus = (actor, employee) => Number(employee.campus_id) === Number(actor.activeCampusId);
const recordOf = (employee) => ({ organizationId: employee.organization_id, departmentId: employee.department_id });

function snapshot(employee) {
  return {
    fullName: employee.full_name,
    employeeNo: employee.employee_no,
    organizationId: Number(employee.organization_id),
    departmentId: employee.department_id == null ? null : Number(employee.department_id),
    designationId: employee.designation_id == null ? null : Number(employee.designation_id),
    staffGroupId: employee.staff_group_id == null ? null : Number(employee.staff_group_id),
    joinedOn: employee.joined_on ?? null,
    status: employee.status,
    leftOn: employee.left_on ?? null,
  };
}

// The organization must be active and on the campus.
async function assertOrganization(actor, organizationId) {
  const organization = await employeeRepository.getOrganization(organizationId);
  if (!organization || Number(organization.campus_id) !== Number(actor.activeCampusId) || !Number(organization.is_active)) {
    throw errors.validation("Choose an active organization of this campus.");
  }
}

// The department and designation must be active and belong to the employee's organization.
async function assertPlacement(organizationId, departmentId, designationId) {
  const [department, designation] = await Promise.all([employeeRepository.getDepartment(departmentId), employeeRepository.getDesignation(designationId)]);
  if (!department || Number(department.organization_id) !== Number(organizationId) || !Number(department.is_active)) {
    throw errors.validation("Choose an active department of this organization.");
  }
  if (!designation || Number(designation.organization_id) !== Number(organizationId) || !Number(designation.is_active)) {
    throw errors.validation("Choose an active designation of this organization.");
  }
}

// The Contact section of the profile shows persons.mobile_no / email; when this screen changes either, the profile's Contact token moves too.
const contactChanged = (stored, data) => (stored.mobile_no ?? null) !== (data.mobileNo ?? null) || (stored.email ?? null) !== (data.email ?? null);

// What the employee edit form may write to persons.mobile_no / email, decided against the LOCKED current row. The form posts the values it
// LOADED (loadedMobileNo / loadedEmail): an untouched field keeps whatever is stored now (the profile may have changed it since the form
// opened); a field the user changed is written only while the stored value is still the loaded one, else the save is refused.
// A caller that sends no loaded values (older callers) writes what it submits, as before.
function resolveContact(locked, data) {
  const resolved = { mobileNo: null, email: null, changed: [] };
  for (const [field, column, loadedKey] of [["mobileNo", "mobile_no", "loadedMobileNo"], ["email", "email", "loadedEmail"]]) {
    const current = locked[column] ?? null;
    const submitted = data[field] ?? null;
    const loaded = data[loadedKey];
    let value = submitted;
    if (loaded !== undefined) {
      if (submitted === loaded) value = current;
      else if (current !== loaded) throw errors.conflict("The mobile number or e-mail was changed by someone else. Reload and try again.");
    }
    resolved[field] = value;
    if (value !== current) resolved.changed.push(field);
  }
  return resolved;
}

async function assertStaffGroup(actor, staffGroupId) {
  if (!staffGroupId) return;
  const group = await employeeRepository.getStaffGroup(staffGroupId);
  if (!group || Number(group.campus_id) !== Number(actor.activeCampusId) || !Number(group.is_active)) throw errors.validation("Choose an active staff group.");
}

export const employeeService = {
  // One page of the employees the user's scope covers. `query` is the page's raw search parameters.
  async list(actor, query = {}) {
    const scope = await requireScope(actor, "HR.EMPLOYEE.VIEW");
    const parsed = employeeFilterSchema.parse({ q: query.q, organizationId: query.organizationId, departmentId: query.departmentId, status: query.status, stage: query.stage });
    const filters = { ...parsed, status: parsed.status === "ALL" ? null : parsed.status };
    const where = scopeSql(scope, SCOPE_COLUMNS, actor);
    let page = parsePage(query.page);
    const pageSize = parsePageSize(query.size); // the screen asks for as many rows as fit its height
    const sort = query.sort ? { key: String(query.sort), dir: query.dir === "desc" ? "desc" : "asc" } : null; // the repository ignores a key it does not know
    let [items, total] = await Promise.all([
      employeeRepository.listEmployees(actor.activeCampusId, where, filters, page, pageSize, sort),
      employeeRepository.countEmployees(actor.activeCampusId, where, filters),
    ]);
    // A page past the end (an old link, a filter that now matches fewer people) shows the last page, so the numbers always agree with the rows.
    const lastPage = Math.max(Math.ceil(total / pageSize), 1);
    if (page > lastPage) {
      page = lastPage;
      items = await employeeRepository.listEmployees(actor.activeCampusId, where, filters, page, pageSize, sort);
    }
    return { items, total, page, pageSize, filters: parsed, sort };
  },

  async get(actor, id) {
    const scope = await requireScope(actor, "HR.EMPLOYEE.VIEW");
    const employee = await employeeRepository.getEmployee(id);
    if (!employee || !inCampus(actor, employee)) throw notFound();
    if (!scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
    const [assignments, terms] = await Promise.all([employeeRepository.listAssignments(id), employmentRepository.listTermsOfEmployment(employee.employment_id)]);
    return { ...employee, assignments, terms };
  },

  // The choice lists of the form and the filters. `organizations` are the ones the user may add an employee to.
  async formOptions(actor) {
    await requireScope(actor, "HR.EMPLOYEE.VIEW");
    const addScope = resolveScope(actor, "HR.EMPLOYEE.ADD");
    const [organizations, departments, designations, categories, staffGroups] = await Promise.all([
      employeeRepository.listOrganizations(actor.activeCampusId),
      employeeRepository.listDepartments(actor.activeCampusId),
      employeeRepository.listDesignations(actor.activeCampusId),
      employmentCategoryService.listActiveByStages(actor, STAGES),
      employeeRepository.listStaffGroups(actor.activeCampusId),
    ]);
    const policy = await hrPolicyService.getPolicy();
    const [bloodGroups, religions, grades, doctorTypes] = await Promise.all(["blood-groups", "religions", "grades", "doctor-types"].map((key) => hrMasterService.listActive(actor, key)));
    const all = organizations.map((o) => ({ id: Number(o.id), name: o.name }));
    return {
      organizations: all,
      // A department-scoped user may add only inside their departments, so the organization itself must be listed for them.
      addOrganizations: all.filter((o) => addScope.all || addScope.organizationIds.includes(o.id) || departments.some((d) => Number(d.organization_id) === o.id && addScope.departmentIds.includes(Number(d.id)))),
      departments: departments.map((d) => ({ id: Number(d.id), name: d.name, organizationId: Number(d.organization_id) })),
      designations: designations.map((g) => ({ id: Number(g.id), name: g.name, organizationId: Number(g.organization_id) })),
      categories: categories.map((c) => ({ id: Number(c.id), name: c.name, stage: c.stage, termMonths: c.term_months == null ? null : Number(c.term_months), hasProbation: Boolean(Number(c.has_probation)) })),
      probationDays: policy.probationDays, // the entry screen shows when a new joiner's probation would end
      staffGroups: staffGroups.map((g) => ({ id: Number(g.id), name: g.name })),
      bloodGroups: bloodGroups.map((m) => ({ id: m.id, name: m.name })),
      religions: religions.map((m) => ({ id: m.id, name: m.name })),
      grades: grades.map((m) => ({ id: m.id, name: m.name })),
      doctorTypes: doctorTypes.map((m) => ({ id: m.id, name: m.name })),
      joiningWindow: { backdateMaxDays: policy.joiningBackdateMaxDays, futureMaxDays: policy.joiningFutureMaxDays },
    };
  },

  // The "region" picker of the add form: active localities whose name matches, each with the district, state and nation above it.
  // Read-only reference data of the actor's campus; at most 20 rows.
  async searchLocalities(actor, q) {
    await requireScope(actor, "HR.EMPLOYEE.ADD");
    const text = String(q ?? "").trim().slice(0, 60);
    if (text.length < 2) return [];
    const rows = await employeeRepository.searchLocalities(actor.activeCampusId, text);
    return rows.map((r) => ({ id: Number(r.id), name: r.name, pincode: r.pincode, district: r.district, state: r.state, nation: r.nation }));
  },

  // People who worked here before and are not employed now (for the add form). Names of people from every organization,
  // so only a user who may add employees to the whole campus sees them.
  async searchFormerPersons(actor, q) {
    const scope = await requireScope(actor, "HR.EMPLOYEE.ADD");
    if (!scope.all) throw errors.forbidden();
    const rows = await employeeRepository.searchFormerPersons(actor.activeCampusId, String(q ?? "").trim().slice(0, 60));
    return rows.map((r) => ({ personId: Number(r.person_id), name: r.full_name, lastEmpNo: r.employee_no, lastEndedOn: r.ended_on, lastStage: r.last_stage }));
  },

  // Adds an employee: a new person, or someone who worked here before (`previousPersonId`). The Emp ID and the Emp No are
  // issued here, in the same transaction (employmentService decides whether the old Emp ID continues).
  async create(actor, input) {
    const data = createEmployeeSchema.parse(input);
    const scope = await requireScope(actor, "HR.EMPLOYEE.ADD");
    if (!scopeAllows(scope, { organizationId: data.organizationId, departmentId: data.departmentId }, actor)) throw errors.forbidden();
    await assertOrganization(actor, data.organizationId);
    await assertPlacement(data.organizationId, data.departmentId, data.designationId);
    await assertStaffGroup(actor, data.staffGroupId);
    // The joining date may be back-dated and set ahead only within the HR policy window.
    const policy = await hrPolicyService.getPolicy();
    const joining = checkJoiningDate({ joinedOn: data.joinedOn, today: campusToday(), backdateMaxDays: policy.joiningBackdateMaxDays, futureMaxDays: policy.joiningFutureMaxDays });
    if (!joining.ok) throw errors.validation(joining.message);
    let previousPerson = null;
    if (data.previousPersonId) {
      // Taking a person's file over is campus-wide data: only a user who may add anywhere on the campus may do it.
      if (!scope.all) throw errors.forbidden();
      const person = await employeeRepository.getPerson(data.previousPersonId);
      if (!person || Number(person.campus_id) !== Number(actor.activeCampusId)) throw errors.validation("Choose a person from the list.");
      previousPerson = person;
    }

    return withTransaction(async (conn) => {
      const personId = data.previousPersonId ?? (await employeeRepository.insertPerson({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn));
      if (data.previousPersonId) {
        await employeeRepository.updatePerson(personId, { ...data, updatedBy: actor.id }, conn);
        if (contactChanged(previousPerson, data)) await profileService.bumpContactToken(conn, personId, actor);
      }
      await profileService.createInitial(conn, actor, personId, data);
      const result = await employmentService.engage(conn, actor, {
        personId,
        organizationId: data.organizationId,
        categoryId: data.employmentCategoryId,
        staffGroupId: data.staffGroupId,
        startedOn: data.joinedOn ?? campusToday(),
        departmentId: data.departmentId,
        designationId: data.designationId,
      });
      return { id: result.employeeId, employeeNo: result.employeeNo, empId: result.empId, personId };
    });
  },

  async update(actor, id, input) {
    const data = updateEmployeeSchema.parse(input);
    const scope = await requireScope(actor, "HR.EMPLOYEE.EDIT");
    const employee = await employeeRepository.getEmployee(id);
    if (!employee || !inCampus(actor, employee)) throw notFound();
    if (!scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
    const before = snapshot(employee);

    const orgChanged = data.organizationId !== before.organizationId;
    const deptChanged = data.departmentId !== before.departmentId;
    const placementChanged = orgChanged || data.departmentId !== before.departmentId || data.designationId !== before.designationId;
    const leaving = before.status === "ACTIVE" && data.status === "LEFT";
    if (leaving && !data.endReason) throw errors.validation("Choose why the employment ended.");
    if (data.status === "CLOSED" && before.status !== "CLOSED") throw errors.validation("A term is closed by approving the next term on the Renewals page, not here.");
    if (before.status !== "ACTIVE" && data.status === "ACTIVE") {
      throw errors.validation("Someone who left, or an earlier term, cannot be switched back on. Add the person again and choose that they worked here before.");
    }
    if (before.status !== "ACTIVE" && placementChanged) throw errors.validation("Only the current term of an employee can change organization, department or designation.");

    // A new assignment starts when the organization, department or designation changes (a transfer keeps both numbers).
    let newFrom = null;
    if (placementChanged) {
      // Nobody can move an employee into an organization or department outside their own scope.
      if (!scopeAllows(scope, { organizationId: data.organizationId, departmentId: data.departmentId }, actor)) throw errors.forbidden("You cannot move an employee to that department.");
      if (orgChanged) await assertOrganization(actor, data.organizationId);
      await assertPlacement(data.organizationId, data.departmentId, data.designationId);
      newFrom = data.effectiveFrom;
      if (!newFrom) throw errors.validation("Enter the date the new organization, department or designation takes effect.");
      if (employee.effective_from && newFrom <= employee.effective_from) throw errors.validation(`The change must take effect after ${employee.effective_from}, when the current assignment started.`);
    }
    await assertStaffGroup(actor, data.staffGroupId);
    // A changed joining date must fall inside the HR policy window (a date already on file may stay as it is).
    if (data.joinedOn && data.joinedOn !== (employee.joined_on ?? null)) {
      const policy = await hrPolicyService.getPolicy();
      const joining = checkJoiningDate({ joinedOn: data.joinedOn, today: campusToday(), backdateMaxDays: policy.joiningBackdateMaxDays, futureMaxDays: policy.joiningFutureMaxDays });
      if (!joining.ok) throw errors.validation(joining.message);
    }
    if (leaving && newFrom && data.leftOn < newFrom) throw errors.validation("The leaving date cannot be before the date the new department or designation takes effect.");
    if (leaving && employee.effective_from && data.leftOn < employee.effective_from) {
      throw errors.validation(`The leaving date cannot be before ${employee.effective_from}, when the current assignment started.`);
    }
    if (leaving && employee.term_start && data.leftOn < employee.term_start) throw errors.validation(`The leaving date cannot be before ${employee.term_start}, when this term started.`);

    await withTransaction(async (conn) => {
      // A renewal or a leave may have committed since the read above: lock the term and look again before changing its placement.
      if (before.status === "ACTIVE") {
        const locked = await employmentRepository.getTermForUpdate(id, conn);
        if (!locked || locked.status !== "ACTIVE") throw errors.conflict("This employee was changed by someone else. Refresh and try again.");
      }
      await assertPayrollOpenForUpdate(conn, id, { before, employee, data, orgChanged, deptChanged, newFrom });
      // The mobile number and e-mail are decided on the locked row (persons first, then the profile's token row, as the profile does).
      const lockedPerson = await employeeRepository.getPersonForUpdate(employee.person_id, conn);
      const contact = resolveContact(lockedPerson ?? {}, data);
      await employeeRepository.updatePerson(employee.person_id, { ...data, mobileNo: contact.mobileNo, email: contact.email, updatedBy: actor.id }, conn);
      if (contact.changed.length) await profileService.bumpContactToken(conn, employee.person_id, actor);
      await employeeRepository.updateEmployee(id, { ...data, updatedBy: actor.id }, conn);
      // The first term of an employment starts on the joining date: when that date moves, the term start (and so its end),
      // the first assignment and a probation not yet confirmed move with it. A renewal term, or a term whose start was
      // already different from the joining date, keeps its own start.
      const joiningMoved = before.status === "ACTIVE" && data.joinedOn && data.joinedOn !== (employee.joined_on ?? null);
      if (joiningMoved) {
        const term = await employmentRepository.getTerm(id, conn);
        if (term && !term.previous_employee_id && term.term_start === employee.joined_on) {
          const assignments = await employeeRepository.listAssignments(id, conn);
          if (assignments.some((a) => a.effective_from !== term.term_start && a.effective_from <= data.joinedOn)) {
            throw errors.validation("The joining date cannot be on or after a later change of department or designation.");
          }
          if (newFrom && newFrom <= data.joinedOn) throw errors.validation("The joining date must be before the date the new department or designation takes effect.");
          const termEnd = termEndOf(data.joinedOn, term.category_term_months === null ? null : Number(term.category_term_months));
          await employmentRepository.updateTermDates(id, { termStart: data.joinedOn, termEnd, updatedBy: actor.id }, conn);
          await employmentRepository.moveAssignmentStart(id, term.term_start, data.joinedOn, conn);
          await employmentRepository.moveProbationStart(id, data.joinedOn, conn);
        }
      }
      if (newFrom) {
        // Close the open assignment the day before, then start the new one (the term, its numbers and its Emp ID stay).
        await employeeRepository.closeOpenAssignment(id, dayBefore(newFrom), conn);
        await employeeRepository.insertAssignment({ employeeId: id, organizationId: data.organizationId, departmentId: data.departmentId, designationId: data.designationId, effectiveFrom: newFrom, createdBy: actor.id }, conn);
      }
      if (leaving) await employmentService.endEmployment(conn, actor, { employeeId: id, leftOn: data.leftOn, reason: data.endReason });
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "employees",
        entityId: Number(id),
        summary: leaving ? `Employee ${employee.employee_no} marked as left` : orgChanged ? `Employee ${employee.employee_no} transferred to another organization` : `Employee ${employee.employee_no} updated`,
        oldValues: before,
        newValues: { fullName: data.fullName, organizationId: data.organizationId, departmentId: data.departmentId, designationId: data.designationId, staffGroupId: data.staffGroupId, joinedOn: data.joinedOn, status: data.status, leftOn: data.status === "LEFT" ? data.leftOn : null, endReason: leaving ? data.endReason : null, ...(contact.changed.length ? { changed: contact.changed } : {}) }, // field names only, never the values
      });
    });
  },

  // The designations the "Change designation" screen may offer, with the organization each belongs to (a designation is per organization).
  async designationChoices(actor) {
    await requireScope(actor, "HR.EMPLOYEE.EDIT");
    const designations = await employeeRepository.listDesignations(actor.activeCampusId);
    return designations.map((g) => ({ id: Number(g.id), name: g.name, organizationId: Number(g.organization_id) }));
  },

  // Changes only the designation of one employee's CURRENT term (a promotion or re-designation). Organization, department, Emp No and Emp ID stay.
  // Same effect as the designation change on the edit form: the open assignment is closed the day before `effectiveFrom` and a new one starts on it.
  async changeDesignation(actor, id, input) {
    const data = changeDesignationSchema.parse(input);
    const scope = await requireScope(actor, "HR.EMPLOYEE.EDIT");
    const employee = await employeeRepository.getEmployee(id);
    if (!employee || !inCampus(actor, employee)) throw notFound();
    if (!scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
    if (employee.status !== "ACTIVE") throw errors.validation("Only the current term of an employee can change designation.");
    if (data.designationId === Number(employee.designation_id)) throw errors.validation("Choose a designation different from the current one.");
    await assertPlacement(employee.organization_id, employee.department_id, data.designationId);
    if (employee.effective_from && data.effectiveFrom <= employee.effective_from) {
      throw errors.validation(`The change must take effect after ${employee.effective_from}, when the current assignment started.`);
    }

    await withTransaction(async (conn) => {
      // A renewal, a leave or another placement change may have committed since the read above: lock the term and look again.
      const locked = await employmentRepository.getTermForUpdate(id, conn);
      if (!locked || locked.status !== "ACTIVE") throw errors.conflict("This employee was changed by someone else. Refresh and try again.");
      const open = await employmentRepository.getOpenAssignment(id, conn);
      if (!open || Number(open.designation_id) !== Number(employee.designation_id) || Number(open.department_id) !== Number(employee.department_id)) {
        throw errors.conflict("This employee was changed by someone else. Refresh and try again.");
      }
      await employeeRepository.closeOpenAssignment(id, dayBefore(data.effectiveFrom), conn);
      await employeeRepository.insertAssignment({ employeeId: id, organizationId: open.organization_id, departmentId: open.department_id, designationId: data.designationId, effectiveFrom: data.effectiveFrom, createdBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "employees",
        entityId: Number(id),
        summary: `Employee ${employee.employee_no} designation changed`,
        oldValues: { designationId: Number(employee.designation_id) },
        newValues: { designationId: data.designationId, effectiveFrom: data.effectiveFrom },
      });
    });
  },

  // The terms that end within the policy's review window (60 days by default), or are already over: the people HR must decide on.
  // A term of a stage that has no next term (Trainee, NATS) is listed with no action: it simply ends.
  async listRenewals(actor, query = {}) {
    const scope = await requireScope(actor, "HR.RENEWAL.VIEW");
    const policy = await hrPolicyService.getPolicy();
    const today = campusToday();
    const cutoff = addDays(today, policy.renewalReviewDays);
    const where = scopeSql(scope, SCOPE_COLUMNS, actor);
    const page = parsePage(query.page);
    const pageSize = parsePageSize(query.size); // the screen asks for as many rows as fit its height
    const parsed = dueFilterSchema.parse({ q: query.q, organizationId: query.organizationId, departmentId: query.departmentId, stage: query.stage, due: query.due });
    const filters = { ...parsed, overdueBefore: parsed.due === "OVERDUE" ? today : null };
    const [rows, total] = await Promise.all([
      employeeRepository.listRenewals(actor.activeCampusId, where, cutoff, page, pageSize, filters),
      employeeRepository.countRenewals(actor.activeCampusId, where, cutoff, filters),
    ]);
    const scheduled = await scheduledTermService.listForTerms(actor, rows.map((row) => row.id)); // Map employeeId -> latest scheduled approval
    const items = rows.map((row) => ({ ...row, daysLeft: renewalDaysLeft(row.term_end, today), nextOptions: nextStageOptions(row.stage), scheduled: scheduled.get(Number(row.id)) ?? null }));
    return { items, total, page, pageSize, filters: parsed, reviewDays: policy.renewalReviewDays, today };
  },

  // The "Probation confirmation" tab of Renewal / Confirmation: open probations ending within the policy's review days (or already over),
  // soonest first. Same window and paging as the renewals; needs the probation View right and is cut to the user's data scope.
  async listProbationsDue(actor, query = {}) {
    const scope = await requireScope(actor, "HR.PROBATION.VIEW");
    const policy = await hrPolicyService.getPolicy();
    const today = campusToday();
    const cutoff = addDays(today, policy.renewalReviewDays);
    const where = scopeSql(scope, SCOPE_COLUMNS, actor);
    const page = parsePage(query.page);
    const pageSize = parsePageSize(query.size);
    const parsed = dueFilterSchema.parse({ q: query.q, organizationId: query.organizationId, departmentId: query.departmentId, due: query.due }); // no stage here
    const filters = { ...parsed, overdueBefore: parsed.due === "OVERDUE" ? today : null };
    const [rows, total] = await Promise.all([
      employeeRepository.listProbationsDue(actor.activeCampusId, where, cutoff, page, pageSize, filters),
      employeeRepository.countProbationsDue(actor.activeCampusId, where, cutoff, filters),
    ]);
    const items = rows.map((row) => ({ ...row, daysLeft: renewalDaysLeft(row.probation_ends_on, today) }));
    return { items, total, page, pageSize, filters: parsed, reviewDays: policy.renewalReviewDays, today };
  },

  // The organizations and departments of the filter row of the Renewal / Confirmation and Probation confirmation lists. Names only, so the
  // right of the list itself is enough (these users need not hold the Employees right).
  async dueFilterOptions(actor, right) {
    await requireScope(actor, right);
    const [organizations, departments] = await Promise.all([employeeRepository.listOrganizations(actor.activeCampusId), employeeRepository.listDepartments(actor.activeCampusId)]);
    return {
      organizations: organizations.map((o) => ({ id: Number(o.id), name: o.name })),
      departments: departments.map((d) => ({ id: Number(d.id), name: d.name, organizationId: Number(d.organization_id) })),
    };
  },

  // The categories the next-term dialog may offer (Contract, Permanent, Post-retirement). The caller's screen is already authorized.
  async renewalCategories(actor) {
    await requireScope(actor, "HR.RENEWAL.VIEW");
    const rows = await employmentCategoryService.listActiveByStages(actor, ["CONTRACT", "PERMANENT", "POST_RETIREMENT"]);
    return rows.map((c) => ({ id: Number(c.id), name: c.name, stage: c.stage }));
  },

  // "Approve and issue next term": a person approved a renewal or a conversion. One transaction: the old term closes, the next
  // opens with a new Emp No, the Emp ID stays (employmentService has the rules).
  async issueNextTerm(actor, employeeId, input) {
    const data = issueTermSchema.parse(input);
    const scope = await requireScope(actor, "HR.RENEWAL.EDIT");
    const employee = await employeeRepository.getEmployee(employeeId);
    if (!employee || !inCampus(actor, employee)) throw notFound();
    if (!scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
    return withTransaction((conn) => employmentService.issueNextTerm(conn, actor, { employeeId, action: data.action, categoryId: data.categoryId, termStart: data.termStart }));
  },

  // The employee a renewal request is about, for someone who holds the renewal Edit right in the employee's scope (the same checks as issuing a term).
  async renewalSubject(actor, employeeId) {
    const scope = await requireScope(actor, "HR.RENEWAL.EDIT");
    const employee = await employeeRepository.getEmployee(employeeId);
    if (!employee || !inCampus(actor, employee)) throw notFound();
    if (!scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
    return employee;
  },

  // What a "send for approval" renewal request carries and the approver sees: what is proposed (renew / convert / close), the category and start of the
  // next term, and when the current term ends. Checked here so nothing is sent that the stage of this term does not allow. Plain values only.
  async renewalRequestPayload(actor, employeeId, input) {
    const data = renewalRequestSchema.parse(input);
    const employee = await this.renewalSubject(actor, employeeId);
    if (employee.status !== "ACTIVE") throw errors.validation("Only the current term of an employee can be renewed, converted or closed.");
    const options = nextStageOptions(employee.stage);
    if (data.action === "RENEW" && !options.renew) throw errors.validation("This kind of term cannot be renewed.");
    if (data.action === "CONVERT" && !options.convert) throw errors.validation("This kind of term cannot be converted.");
    if (data.action === "CLOSE" && !options.close) throw errors.validation("This kind of term has no contract to close.");
    const base = { action: data.action, stage: employee.stage, termEnd: employee.term_end ?? null };
    if (data.action === "CLOSE") return { ...base, leftOn: employee.term_end ?? campusToday() }; // the contract ends on its end day
    const categories = await employmentCategoryService.listActiveByStages(actor, STAGES);
    const category = categories.find((c) => Number(c.id) === Number(data.categoryId));
    return { ...base, categoryId: Number(data.categoryId), categoryName: category?.name ?? null, termStart: data.termStart };
  },

  // "Close the contract": the term ends on its end day and the employment ends (reason: contract completed). One transaction (employmentService has the rules).
  async closeContract(actor, employeeId) {
    const employee = await this.renewalSubject(actor, employeeId);
    if (employee.status !== "ACTIVE") throw errors.validation("Only the current term of an employee can be closed.");
    if (!nextStageOptions(employee.stage).close) throw errors.validation("This kind of term has no contract to close.");
    const leftOn = employee.term_end ?? campusToday();
    return withTransaction((conn) => employmentService.endEmployment(conn, actor, { employeeId, leftOn, reason: "COMPLETED" }));
  },

  // For other modules (rule 2: they never read HR tables themselves). Active employees matching a search; the calling
  // module has already authorized its own user for its own screen.
  async searchForPicker(actor, q) {
    const rows = await employeeRepository.searchActive(actor.activeCampusId, String(q ?? "").trim().slice(0, 60));
    return rows.map((r) => ({ id: Number(r.id), employeeNo: r.employee_no, name: r.full_name, department: r.department_name ?? null }));
  },

  // For other modules: the display details of employees they already reference, keyed by id. Includes people who have
  // left (`active: false`), because a record keeps naming them.
  async describe(actor, ids) {
    const wanted = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    const rows = await employeeRepository.listByIds(actor.activeCampusId, wanted);
    return new Map(rows.map((r) => [Number(r.id), { id: Number(r.id), employeeNo: r.employee_no, name: r.full_name, department: r.department_name ?? null, active: r.status === "ACTIVE" || Boolean(Number(r.employment_active)) }]));
  },
};
