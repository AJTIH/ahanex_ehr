import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { mfaRequiredRoles } from "@/lib/auth/config";
import { maskMobile, normaliseMobile } from "@/lib/auth/mobile";
import { canGrantSensitive, requireSensitiveGrantor } from "@/lib/auth/sensitive";
import { canManageMfaSwitch, requireMfaSwitchManager } from "@/lib/auth/mfa-admin";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/password";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import * as roleRepository from "@/features/role/repositories/roleRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import * as passwordHistoryRepository from "@/features/auth/repositories/passwordHistoryRepository";
import { mfaService } from "@/features/auth/services/mfaService";
import { passwordService } from "@/features/auth/services/passwordService";
import { auditService } from "@/services/auditService";
import { employeeService } from "@/features/employee/services/employeeService";
import { isMailConfigured, sendMail } from "@/lib/mail/mailer";
import { generatePassword } from "@/features/user/lib/generate-password";
import {
  assignRoleSchema,
  createEmployeeUserSchema,
  createUserSchema,
  updateUserSchema,
  userStatusSchema,
} from "@/features/user/validations/user-validation";

const notFound = () => new AppError("User not found.", { code: "USER_NOT_FOUND", status: 404 });

async function loadUser(id) {
  const user = await userAdminRepository.getUserDetail(id);
  if (!user) throw notFound();
  return user;
}

// Privilege-escalation guard: you may only grant or remove a role whose permissions you hold
// yourself at that campus.
async function assertCanManageRole(actor, roleId, campusId) {
  const role = await roleRepository.getRole(roleId);
  if (!role || !Number(role.is_active)) {
    throw errors.validation("Choose an active role.");
  }
  const perms = await roleRepository.findRolePermissions(roleId);
  if (!perms.every((p) => hasPermission(actor, p.code, campusId))) {
    throw errors.forbidden("You cannot manage a role that has permissions you do not hold.");
  }
  return role;
}

async function assertCampusActive(campusId) {
  const campuses = await userAdminRepository.listActiveCampuses();
  const campus = campuses.find((p) => Number(p.id) === Number(campusId));
  if (!campus) throw errors.validation("Choose an active campus.");
  return campus;
}

// What an assignment's scope points at. The organization / department must exist, be active and belong to the campus
// (there is no foreign key on scope_id, so this check is the integrity rule). The Super Administrator is the
// break-glass role and is always campus-wide. Returns a short label for the audit row and messages.
async function resolveScopeTarget(roleCode, campusId, scopeType, scopeId) {
  if (scopeType === "CAMPUS") return "whole campus";
  if (roleCode === "SUPER_ADMIN") {
    throw errors.validation("The Super Administrator role always applies to the whole campus.");
  }
  if (scopeType === "SELF") return "own records";
  if (scopeType === "ORGANIZATION") {
    const organization = (await userAdminRepository.listActiveOrganizations(campusId)).find((o) => Number(o.id) === Number(scopeId));
    if (!organization) throw errors.validation("Choose an active organization of this campus.");
    return `organization ${organization.code}`;
  }
  const department = (await userAdminRepository.listActiveDepartments(campusId)).find((d) => Number(d.id) === Number(scopeId));
  if (!department) throw errors.validation("Choose an active department of this campus.");
  return `department ${department.code}`;
}

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record(
    { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry },
    conn,
  );
}

export const userService = {
  async list(actor) {
    await requirePermission(actor, "USER.VIEW");
    return userAdminRepository.listUsers();
  },

  async get(actor, id) {
    await requirePermission(actor, "USER.VIEW");
    const user = await loadUser(id);
    const assignments = await userAdminRepository.listAssignments(id);
    return { ...user, assignments };
  },

  // The people of the actor's campus a login may be linked to (the "Linked employee" picker of the Edit user form).
  async linkablePersons(actor, userId) {
    await requirePermission(actor, "USER.EDIT");
    const rows = await userAdminRepository.listLinkablePersons(actor.activeCampusId, Number(userId));
    return rows.map((row) => ({ id: Number(row.id), name: row.full_name, employeeNo: row.employee_no ?? null }));
  },

  // Campuses and roles the actor can hand out (for the create/assign selects).
  async assignmentOptions(actor) {
    await requirePermission(actor, "USER.VIEW");
    const [campuses, roles] = await Promise.all([
      userAdminRepository.listActiveCampuses(),
      roleRepository.listRoles(),
    ]);
    // Organizations and departments a role can be limited to (the form offers them per campus).
    const [organizations, departments] = await Promise.all([
      Promise.all(campuses.map((c) => userAdminRepository.listActiveOrganizations(c.id).then((rows) => rows.map((o) => ({ ...o, campus_id: c.id }))))),
      Promise.all(campuses.map((c) => userAdminRepository.listActiveDepartments(c.id))),
    ]);
    return {
      campuses,
      organizations: organizations.flat(),
      departments: departments.flat(),
      roles: roles
        .filter((r) => Number(r.is_active))
        .map((r) => ({ id: r.id, code: r.code, name: r.name, description: r.description ?? null })),
      canManageRoles: hasPermission(actor, "ROLE.EDIT"),
      // The Allow sensitive-data access switch is shown only to a Super Administrator / Administrator.
      canGrantSensitive: canGrantSensitive(actor),
      // The Disable two-factor switch is shown only to a Super Administrator / Administrator too.
      canManageMfaSwitch: canManageMfaSwitch(actor),
      // Role codes that force two-factor (MFA_REQUIRED_ROLES), so the form can say so.
      mfaRoleCodes: mfaRequiredRoles(),
    };
  },

  async create(actor, input) {
    const data = createUserSchema.parse(input);
    await requirePermission(actor, "USER.ADD");

    // Every role at every campus is checked before anything is written.
    for (const campusId of new Set(data.assignments.map((a) => a.campusId))) {
      await requirePermission(actor, "ROLE.EDIT", campusId);
      await assertCampusActive(campusId);
    }
    for (const { roleId, campusId } of data.assignments) {
      await assertCanManageRole(actor, roleId, campusId);
    }

    if (data.sendSetPasswordLink) {
      if (!data.email) throw errors.validation("Enter an email address to send a set-password link.");
      if (!data.allowSignIn) throw errors.validation("Allow sign-in to send a set-password link.");
    }

    const policy = validatePasswordPolicy(data.temporaryPassword, { username: data.username, email: data.email });
    if (!policy.ok) throw errors.validation(policy.message);

    if (data.allowOtp && !data.mobile) {
      throw errors.validation("Add a mobile number to allow OTP sign-in.", { mobile: ["Enter the mobile number the code is sent to."] });
    }
    if (data.allowSensitive) await requireSensitiveGrantor(actor);
    if (data.disableMfa) await requireMfaSwitchManager(actor);

    const passwordHash = await hashPassword(data.temporaryPassword);
    const status = data.allowSignIn ? "ACTIVE" : "DISABLED";
    let created;
    try {
      created = await withTransaction(async (conn) => {
        const id = await userAdminRepository.insertUser(
          {
            ...data,
            passwordHash,
            status,
            mustChangePassword: data.forcePasswordChange,
            // "Require" and "Disable" cannot both hold: disabled wins.
            mfaRequired: data.requireMfa && !data.disableMfa,
            mfaDisabled: data.disableMfa,
            otpEnabled: data.allowOtp,
            sensitiveAccess: data.allowSensitive,
            createdBy: actor.id,
          },
          conn,
        );
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "users",
          entityId: id,
          summary: `User ${data.username} created`,
          newValues: {
            username: data.username,
            email: data.email ?? null,
            displayName: data.displayName,
            status,
            mustChangePassword: data.forcePasswordChange,
            mfaRequired: data.requireMfa && !data.disableMfa,
            mfaDisabled: data.disableMfa,
            otpEnabled: data.allowOtp,
            sensitiveAccess: data.allowSensitive,
            mobile: data.mobile ? maskMobile(data.mobile) : null,
            gender: data.gender ?? null,
          },
        });
        if (data.disableMfa) {
          await audit(actor, conn, {
            eventType: "PERMISSION_CHANGE",
            entityType: "users",
            entityId: id,
            summary: `Two-factor authentication switched off for ${data.username}`,
            oldValues: { mfaDisabled: false },
            newValues: { mfaDisabled: true },
          });
        }
        for (const { roleId, campusId } of data.assignments) {
          await userAdminRepository.insertAssignment({ userId: id, roleId, campusId, assignedBy: actor.id }, conn);
          await audit(actor, conn, {
            eventType: "PERMISSION_CHANGE",
            entityType: "users",
            entityId: id,
            campusId,
            summary: `Role assigned to ${data.username}`,
            newValues: { roleId, campusId },
          });
        }
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw errors.conflict("A user with this username or email already exists.");
      }
      throw error;
    }

    if (!data.sendSetPasswordLink) return created;

    // The account already exists, so a mail failure must not undo it: report it and let the admin retry
    // from the users list (Actions > set-password link).
    try {
      await passwordService.issueAdminLink(actor, created.id, { sendEmail: true });
      return { ...created, linkEmailed: true };
    } catch (error) {
      return { ...created, linkEmailed: false, linkError: error?.message ?? "The email could not be sent." };
    }
  },

  // The roles the "Create login" dialog of the Employees list may offer: only to someone who can also assign roles at the
  // actor's campus, and only roles whose permissions the actor holds there (the same rule assignRole enforces on submit).
  async loginRoleOptions(actor) {
    await requirePermission(actor, "USER.ADD");
    if (!hasPermission(actor, "ROLE.EDIT", actor.activeCampusId)) return [];
    const roles = (await roleRepository.listRoles()).filter((r) => Number(r.is_active));
    const grantable = await Promise.all(
      roles.map(async (r) => {
        const perms = await roleRepository.findRolePermissions(r.id);
        return perms.every((p) => hasPermission(actor, p.code, actor.activeCampusId)) ? r : null;
      }),
    );
    return grantable.filter(Boolean).map((r) => ({ id: r.id, code: r.code, name: r.name }));
  },

  // From the Employees list: make a login for an employee and link it to their person record. A temporary password is generated
  // here (never typed by anyone), the account must change it at first sign-in, and it is emailed when an address is given;
  // without an address (or if the mail fails) it is returned once so the administrator can hand it over. A role may be given in
  // the same step (it needs ROLE.EDIT and the "only grant what you hold" rule, like any assignment); otherwise it is given later.
  async createForEmployee(actor, employeeId, input) {
    const data = createEmployeeUserSchema.parse(input);
    await requirePermission(actor, "USER.ADD");
    const employee = await employeeService.get(actor, employeeId); // campus + data-scope check of the employee
    if (employee.status !== "ACTIVE") throw errors.validation("Only an active employee can be given a login.");
    const holder = await userAdminRepository.findUserLinkedToPerson(employee.person_id);
    if (holder) throw errors.conflict(`This employee already has a login (${holder.username}).`);

    // The role, checked before anything is written. "Applies to" an organization / department means the employee's own.
    let grant = null;
    if (data.roleId != null) {
      const campusId = Number(employee.campus_id);
      await requirePermission(actor, "ROLE.EDIT", campusId);
      const role = await assertCanManageRole(actor, data.roleId, campusId);
      await assertCampusActive(campusId);
      const scopeId = data.scopeType === "ORGANIZATION" ? employee.organization_id : data.scopeType === "DEPARTMENT" ? employee.department_id : null;
      if ((data.scopeType === "ORGANIZATION" || data.scopeType === "DEPARTMENT") && scopeId == null) {
        throw errors.validation(`This employee has no ${data.scopeType === "ORGANIZATION" ? "organization" : "department"} to limit the role to.`);
      }
      const scopeLabel = await resolveScopeTarget(role.code, campusId, data.scopeType, scopeId);
      grant = { role, campusId, scopeType: data.scopeType, scopeId: scopeId == null ? null : Number(scopeId), scopeLabel };
    }

    let password = generatePassword();
    for (let i = 0; i < 5 && !validatePasswordPolicy(password, { username: data.username, email: data.email }).ok; i += 1) password = generatePassword();
    const policy = validatePasswordPolicy(password, { username: data.username, email: data.email });
    if (!policy.ok) throw errors.validation(policy.message);
    const passwordHash = await hashPassword(password);

    let id;
    try {
      id = await withTransaction(async (conn) => {
        const userId = await userAdminRepository.insertUser(
          {
            username: data.username,
            email: data.email,
            mobile: employee.mobile_no ? normaliseMobile(employee.mobile_no) : null,
            displayName: employee.full_name,
            passwordHash,
            status: "ACTIVE",
            mustChangePassword: true,
            createdBy: actor.id,
          },
          conn,
        );
        await userAdminRepository.setPersonLink(userId, employee.person_id, actor.id, conn);
        await passwordHistoryRepository.insert(userId, passwordHash, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "users",
          entityId: userId,
          summary: `User ${data.username} created for employee ${employee.employee_no}`,
          newValues: { username: data.username, email: data.email ?? null, displayName: employee.full_name, status: "ACTIVE", mustChangePassword: true, personId: Number(employee.person_id) },
        });
        if (grant) {
          await userAdminRepository.insertAssignment(
            { userId, roleId: grant.role.id, campusId: grant.campusId, scopeType: grant.scopeType, scopeId: grant.scopeId, assignedBy: actor.id },
            conn,
          );
          await audit(actor, conn, {
            eventType: "PERMISSION_CHANGE",
            entityType: "users",
            entityId: userId,
            campusId: grant.campusId,
            summary: `Role ${grant.role.code} assigned to ${data.username} (${grant.scopeLabel})`,
            newValues: { role: grant.role.code, campusId: grant.campusId, scopeType: grant.scopeType, scopeId: grant.scopeId },
          });
        }
        return userId;
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That username, email or employee already has a login.");
      throw error;
    }

    // The account exists either way: a mail problem is reported, never undone.
    let emailed = false;
    const mailNotConfigured = Boolean(data.email) && !isMailConfigured();
    if (data.email && !mailNotConfigured) {
      emailed = await sendMail({
        to: data.email,
        subject: "Your Ahanex account",
        text: `An account has been created for you.

Username: ${data.username}
Temporary password: ${password}

Sign in at ${process.env.APP_URL ?? ""}/login. You will be asked to choose a new password at your first sign-in.`,
      });
    }
    return { id, username: data.username, emailed, mailNotConfigured, temporaryPassword: emailed ? null : password, roleName: grant?.role.name ?? null };
  },

  async update(actor, id, input) {
    const data = updateUserSchema.parse(input);
    await requirePermission(actor, "USER.EDIT");
    const before = await loadUser(id);

    const mobile = data.mobile === undefined ? before.mobile : data.mobile;
    const otpEnabled = data.allowOtp === undefined ? Boolean(Number(before.otp_enabled)) : data.allowOtp;
    if (otpEnabled && !mobile) {
      throw errors.validation("Add a mobile number to allow OTP sign-in.", { mobile: ["Enter the mobile number the code is sent to."] });
    }
    const mask = (value) => (value ? maskMobile(value) : null);

    // The sensitive-data switch: left alone unless sent, and only a Super Administrator / Administrator may change it.
    const wasSensitive = Boolean(Number(before.sensitive_access));
    const sensitiveChanged = data.allowSensitive !== undefined && data.allowSensitive !== wasSensitive;
    if (sensitiveChanged) await requireSensitiveGrantor(actor);

    // The disable two-factor switch: left alone unless sent, only a Super Administrator / Administrator may change it, and
    // never on your own account (the same reason you cannot reset your own two-factor: it would bypass the very check).
    const wasMfaDisabled = Boolean(Number(before.mfa_disabled));
    const mfaSwitchChanged = data.disableMfa !== undefined && data.disableMfa !== wasMfaDisabled;
    if (mfaSwitchChanged) {
      await requireMfaSwitchManager(actor);
      if (Number(id) === actor.id) throw errors.validation("You cannot change the two-factor switch of your own account.");
    }

    // The link to a person: left alone unless sent. The person must be of the actor's campus and not already tied to another login.
    const wasPersonId = before.person_id ? Number(before.person_id) : null;
    const personChanged = data.personId !== undefined && data.personId !== wasPersonId;
    if (personChanged && data.personId !== null) {
      const person = await userAdminRepository.getPersonForLink(data.personId);
      if (!person || Number(person.campus_id) !== Number(actor.activeCampusId)) throw errors.validation("Choose an employee of this campus.");
      const holder = await userAdminRepository.findUserLinkedToPerson(data.personId);
      if (holder && Number(holder.id) !== Number(id)) throw errors.conflict(`That employee already has a login (${holder.username}).`);
    }

    try {
      await withTransaction(async (conn) => {
        await userAdminRepository.updateProfile(
          id,
          { displayName: data.displayName, email: data.email, mobile: data.mobile, gender: data.gender, otpEnabled: data.allowOtp, mfaDisabled: mfaSwitchChanged ? data.disableMfa : undefined, sensitiveAccess: data.allowSensitive },
          actor.id,
          conn,
        );
        if (personChanged) {
          await userAdminRepository.setPersonLink(id, data.personId, actor.id, conn);
          await audit(actor, conn, {
            eventType: "PERMISSION_CHANGE",
            entityType: "users",
            entityId: Number(id),
            summary: data.personId === null ? `Employee unlinked from user ${before.username}` : `User ${before.username} linked to person #${data.personId}`,
            oldValues: { personId: wasPersonId },
            newValues: { personId: data.personId },
          });
        }
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityType: "users",
          entityId: Number(id),
          summary: `User ${before.username} updated`,
          // The number itself is personal data: audit rows only ever carry it masked.
          oldValues: { displayName: before.display_name, email: before.email, mobile: mask(before.mobile), gender: before.gender ?? null, otpEnabled: Boolean(Number(before.otp_enabled)) },
          newValues: { displayName: data.displayName, email: data.email ?? null, mobile: mask(mobile), gender: data.gender === undefined ? before.gender ?? null : data.gender, otpEnabled },
        });
        if (mfaSwitchChanged) {
          await audit(actor, conn, {
            eventType: "PERMISSION_CHANGE",
            entityType: "users",
            entityId: Number(id),
            summary: `Two-factor authentication ${data.disableMfa ? "switched off" : "switched back on"} for ${before.username}`,
            oldValues: { mfaDisabled: wasMfaDisabled },
            newValues: { mfaDisabled: data.disableMfa },
          });
        }
        if (sensitiveChanged) {
          await audit(actor, conn, {
            eventType: "PERMISSION_CHANGE",
            entityType: "users",
            entityId: Number(id),
            summary: `Sensitive-data access ${data.allowSensitive ? "switched on" : "switched off"} for ${before.username}`,
            oldValues: { sensitiveAccess: wasSensitive },
            newValues: { sensitiveAccess: data.allowSensitive },
          });
        }
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That email is already used by another user.");
      throw error;
    }
  },

  async setStatus(actor, id, statusInput) {
    const status = userStatusSchema.parse(statusInput);
    await requirePermission(actor, "USER.EDIT");
    if (Number(id) === actor.id) {
      throw errors.validation("You cannot change the status of your own account.");
    }
    const before = await loadUser(id);
    if (status !== "ACTIVE" && before.status === "ACTIVE") {
      const others = await userAdminRepository.countActiveSuperAdminAssignments({ excludeUserId: id });
      const mine = await userAdminRepository.listAssignments(id);
      if (mine.some((a) => a.role_code === "SUPER_ADMIN") && others === 0) {
        throw errors.conflict("This is the last active Super Administrator and cannot be disabled or locked.");
      }
    }
    await withTransaction(async (conn) => {
      await userAdminRepository.setStatus(id, status, actor.id, conn);
      if (status !== "ACTIVE") {
        await sessionRepository.revokeAllForUser(id, "ADMIN", null, conn);
      }
      await audit(actor, conn, {
        eventType: status === "ACTIVE" ? "UPDATE" : "DEACTIVATE",
        entityType: "users",
        entityId: Number(id),
        summary: `User ${before.username} status ${before.status} → ${status}`,
        oldValues: { status: before.status },
        newValues: { status },
      });
    });
  },

  async revokeSessions(actor, id) {
    await requirePermission(actor, "SESSION.REVOKE");
    const user = await loadUser(id);
    await withTransaction(async (conn) => {
      const keep = Number(id) === actor.id ? actor.sessionId : null; // never cut your own branch
      const count = await sessionRepository.revokeAllForUser(id, "ADMIN", keep, conn);
      await audit(actor, conn, {
        eventType: "SESSION_REVOKED",
        entityType: "users",
        entityId: Number(id),
        summary: `${count} session(s) of ${user.username} revoked by administrator`,
      });
    });
  },

  // Administrator sets a temporary password (people without a mailbox, locked-out users). It must be changed at the
  // next sign-in, every session of the user ends, and the password itself is never written to the audit row.
  async setTemporaryPassword(actor, id, password) {
    await requirePermission(actor, "USER.EDIT");
    if (Number(id) === actor.id) throw errors.validation("You cannot set a temporary password for your own account.");
    const user = await loadUser(id);
    const policy = validatePasswordPolicy(password, { username: user.username, email: user.email });
    if (!policy.ok) throw errors.validation(policy.message);
    const passwordHash = await hashPassword(password);
    await withTransaction(async (conn) => {
      await userAdminRepository.setTemporaryPassword(id, passwordHash, actor.id, conn);
      await passwordHistoryRepository.insert(id, passwordHash, conn);
      await sessionRepository.revokeAllForUser(id, "ADMIN", null, conn);
      await audit(actor, conn, {
        eventType: "PASSWORD_RESET_BY_ADMIN",
        entityType: "users",
        entityId: Number(id),
        summary: `Temporary password set for ${user.username}; change required at next sign-in`,
      });
    });
  },

  // Lost authenticator and recovery codes: forget the user's second factor and end their sessions, so
  // the next sign-in starts enrolment again. Not for yourself - that would bypass the very check.
  async resetMfa(actor, id) {
    await requirePermission(actor, "USER.EDIT");
    if (Number(id) === actor.id) throw errors.validation("You cannot reset your own two-factor authentication.");
    const user = await loadUser(id);
    await withTransaction(async (conn) => {
      await mfaService.reset(id, conn);
      await sessionRepository.revokeAllForUser(id, "ADMIN", null, conn);
      await audit(actor, conn, {
        eventType: "MFA_RESET",
        entityType: "users",
        entityId: Number(id),
        summary: `Two-factor authentication of ${user.username} reset by administrator`,
      });
    });
  },

  async assignRole(actor, userId, input) {
    const { roleId, campusId, scopeType, scopeId } = assignRoleSchema.parse(input);
    // Only a campus-wide ROLE.EDIT can assign roles: a scoped one never counts for administration, so nobody can
    // hand out more than their own scope covers.
    await requirePermission(actor, "ROLE.EDIT", campusId);
    const user = await loadUser(userId);
    const role = await assertCanManageRole(actor, roleId, campusId);
    const campus = await assertCampusActive(campusId);
    const scopeLabel = await resolveScopeTarget(role.code, campusId, scopeType, scopeId);
    try {
      await withTransaction(async (conn) => {
        await userAdminRepository.insertAssignment(
          { userId, roleId, campusId, scopeType, scopeId, assignedBy: actor.id },
          conn,
        );
        await audit(actor, conn, {
          eventType: "PERMISSION_CHANGE",
          entityType: "users",
          entityId: Number(userId),
          campusId,
          summary: `Role ${role.code} assigned to ${user.username} at ${campus.code} (${scopeLabel})`,
          newValues: { role: role.code, campus: campus.code, scopeType, scopeId },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("The user already has this role with that scope.");
      throw error;
    }
  },

  async removeAssignment(actor, assignmentId) {
    const assignment = await userAdminRepository.getAssignment(assignmentId);
    if (!assignment) throw new AppError("Assignment not found.", { code: "NOT_FOUND", status: 404 });
    await requirePermission(actor, "ROLE.EDIT", assignment.campus_id);
    await assertCanManageRole(actor, assignment.role_id, assignment.campus_id).catch((error) => {
      // An inactive role can still be unassigned; only the permission check matters then.
      if (error?.code === "VALIDATION_ERROR") return;
      throw error;
    });
    if (assignment.role_code === "SUPER_ADMIN" && (assignment.scope_type ?? "CAMPUS") === "CAMPUS") {
      const remaining = await userAdminRepository.countActiveSuperAdminAssignments({
        excludeAssignmentId: assignment.id,
      });
      if (remaining === 0) {
        throw errors.conflict("This is the last active Super Administrator assignment and cannot be removed.");
      }
    }
    const user = await loadUser(assignment.user_id);
    await withTransaction(async (conn) => {
      await userAdminRepository.deleteAssignment(assignment.id, conn);
      await audit(actor, conn, {
        eventType: "PERMISSION_CHANGE",
        entityType: "users",
        entityId: Number(assignment.user_id),
        campusId: Number(assignment.campus_id),
        summary: `Role ${assignment.role_code} removed from ${user.username} at ${assignment.campus_code} (${assignment.scope_type ?? "CAMPUS"})`,
        oldValues: {
          role: assignment.role_code,
          campus: assignment.campus_code,
          scopeType: assignment.scope_type ?? "CAMPUS",
          scopeId: assignment.scope_id ?? null,
        },
      });
    });
  },
};
