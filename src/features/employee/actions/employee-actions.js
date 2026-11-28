"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { employeeService } from "@/features/employee/services/employeeService";
import { scheduledTermService } from "@/features/employee/services/scheduledTermService";
import { approvalService } from "@/features/approval/services/approvalService";
import { errors } from "@/lib/errors";
import { issueTermSchema, renewalRequestSchema } from "@/features/employee/validations/employee-validation";

export async function createEmployeeAction(data) {
  return runAction(async (actor) => {
    const result = await employeeService.create(actor, data);
    revalidatePath("/hr/employees");
    return result;
  });
}

export async function updateEmployeeAction(id, data) {
  return runAction(async (actor) => {
    await employeeService.update(actor, id, data);
    revalidatePath("/hr/employees");
    return { ok: true };
  });
}

// "Change designation": a new designation for one employee from a given day. The service checks the right, the data scope and the rules.
export async function changeDesignationAction(id, data) {
  return runAction(async (actor) => {
    await employeeService.changeDesignation(actor, id, data);
    revalidatePath("/hr/designation-change");
    revalidatePath("/hr/employees");
    return { ok: true };
  });
}

// "Worked here before": the people who left, for the add form. Read-only; the service checks the right.
export async function searchFormerPersonsAction(q) {
  return runAction((actor) => employeeService.searchFormerPersons(actor, q));
}

// Renew for another term, convert to permanent, or close the contract: the sender picks one and sends it. It follows the "Approval required" switch of
// Contract renewal (Settings -> Approval workflows). ON: it goes through the matching workflow and is done when the last stage approves; with no workflow
// created it is refused with a message and nothing is done. OFF: it is done directly.
export async function issueNextTermAction(employeeId, data) {
  return runAction(async (actor) => {
    const parsed = renewalRequestSchema.parse(data);
    const payload = await employeeService.renewalRequestPayload(actor, employeeId, parsed);
    const submitted = await approvalService.submit(actor, { documentType: "CONTRACT_RENEWAL", subjectId: employeeId, payload });
    let result;
    if (!submitted.direct) result = { pendingApproval: true, requestNo: submitted.requestNo };
    else if (parsed.action === "CLOSE") result = (await employeeService.closeContract(actor, employeeId)) ?? { ok: true };
    else result = await employeeService.issueNextTerm(actor, employeeId, issueTermSchema.parse(parsed));
    revalidatePath("/hr/renewals");
    revalidatePath("/hr/employees");
    revalidatePath("/approvals");
    return result;
  });
}

// "Approve now, run on the start day": HR schedules a renewal / conversion for a future start (needs the automatic-renewal switch). It skips the workflow,
// so it is refused while "Approval required" is on for Contract renewal: send it for approval instead.
export async function scheduleNextTermAction(employeeId, data) {
  return runAction(async (actor) => {
    if (await approvalService.isRequired("CONTRACT_RENEWAL")) {
      throw errors.validation("Approval is required for contract renewal. Use \"Send for approval\"; the approval authority approves it.");
    }
    const result = await scheduledTermService.schedule(actor, employeeId, data);
    revalidatePath("/hr/renewals");
    revalidatePath("/hr/employees");
    return result;
  });
}

export async function cancelScheduledTermAction(id) {
  return runAction(async (actor) => {
    const result = await scheduledTermService.cancel(actor, id);
    revalidatePath("/hr/renewals");
    revalidatePath("/hr/employees");
    return result;
  });
}

// The "region" picker of the add form: localities by name, each with its district, state and nation. Read-only; the service checks the right.
export async function searchLocalitiesAction(q) {
  return runAction((actor) => employeeService.searchLocalities(actor, q));
}
