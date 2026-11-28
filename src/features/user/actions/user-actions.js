"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { userService } from "@/features/user/services/userService";
import { passwordService } from "@/features/auth/services/passwordService";

// Each action: authenticate -> exactly one service call (which checks the permission) -> revalidate.

export async function createUserAction(data) {
  return runAction(async (actor) => {
    const result = await userService.create(actor, data);
    revalidatePath("/users");
    return result;
  });
}

export async function createUserForEmployeeAction(employeeId, data) {
  return runAction(async (actor) => {
    const result = await userService.createForEmployee(actor, employeeId, data);
    revalidatePath("/users");
    revalidatePath("/hr/employees");
    return result;
  });
}

export async function updateUserAction(id, data) {
  return runAction(async (actor) => {
    await userService.update(actor, id, data);
    revalidatePath("/users");
    return { ok: true };
  });
}

export async function setUserStatusAction(id, status) {
  return runAction(async (actor) => {
    await userService.setStatus(actor, id, status);
    revalidatePath("/users");
    return { ok: true };
  });
}

export async function setTemporaryPasswordAction(id, password) {
  return runAction(async (actor) => {
    await userService.setTemporaryPassword(actor, id, password);
    revalidatePath("/users");
    return { ok: true };
  });
}

export async function revokeUserSessionsAction(id) {
  return runAction(async (actor) => {
    await userService.revokeSessions(actor, id);
    return { ok: true };
  });
}

// Returns { link, emailed }: the link is shown once to the administrator and never stored in clear.
export async function issuePasswordLinkAction(id, { sendEmail = false } = {}) {
  return runAction(async (actor) => passwordService.issueAdminLink(actor, id, { sendEmail }));
}

export async function resetUserMfaAction(id) {
  return runAction(async (actor) => {
    await userService.resetMfa(actor, id);
    return { ok: true };
  });
}

export async function assignRoleAction(userId, data) {
  return runAction(async (actor) => {
    await userService.assignRole(actor, userId, data);
    revalidatePath(`/users/${userId}/edit`);
    revalidatePath("/users");
    return { ok: true };
  });
}

export async function removeAssignmentAction(userId, assignmentId) {
  return runAction(async (actor) => {
    await userService.removeAssignment(actor, assignmentId);
    revalidatePath(`/users/${userId}/edit`);
    revalidatePath("/users");
    return { ok: true };
  });
}
