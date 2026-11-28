"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { departmentService } from "@/features/department/services/departmentService";
import { departmentApproverService } from "@/features/department/services/departmentApproverService";

export async function createDepartmentAction(data) {
  return runAction(async (actor) => {
    const result = await departmentService.create(actor, data);
    revalidatePath("/departments");
    return result;
  });
}

export async function updateDepartmentAction(id, data) {
  return runAction(async (actor) => {
    await departmentService.update(actor, id, data);
    revalidatePath("/departments");
    return { ok: true };
  });
}

// Department approvers (OQ14): dated head / incharge rows; the service checks DEPARTMENT.EDIT in scope and audits.
export async function addDepartmentApproverAction(departmentId, data) {
  return runAction(async (actor) => {
    const result = await departmentApproverService.add(actor, departmentId, data);
    revalidatePath(`/departments/${departmentId}/edit`);
    return result;
  });
}

export async function endDepartmentApproverAction(departmentId, approverId, data) {
  return runAction(async (actor) => {
    const result = await departmentApproverService.end(actor, departmentId, approverId, data);
    revalidatePath(`/departments/${departmentId}/edit`);
    return result;
  });
}

export async function switchOffDepartmentApproverAction(departmentId, approverId) {
  return runAction(async (actor) => {
    const result = await departmentApproverService.switchOff(actor, departmentId, approverId);
    revalidatePath(`/departments/${departmentId}/edit`);
    return result;
  });
}
