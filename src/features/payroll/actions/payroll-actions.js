"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { payrollPeriodService } from "@/features/payroll/services/payrollPeriodService";
import { payrollReviewService } from "@/features/payroll/services/payrollReviewService";

// Controllers only: authenticate (runAction), call ONE service function, refresh the screen. The services check the rights, the scope and the rules.
function refresh() {
  revalidatePath("/hr/payroll");
}

// { periodId, blockers, warnings }; periodId is null (nothing written) when the pre-check blocks. Passed through as it is.
export async function startRunAction(input) {
  return runAction(async (actor) => {
    const result = await payrollPeriodService.start(actor, input);
    refresh();
    return result;
  });
}

// "Start all clean departments": { started, blocked, skipped }, every department in exactly one list (and, only when something unexpected happened, `failed`:
// [{ departmentId, reason }] and `notTried`: [departmentId], whose departments are also in skipped). Each department is its own transaction, so a blocked or
// failing department never undoes the others. Passed through as it is.
export async function startManyAction(input) {
  return runAction(async (actor) => {
    const result = await payrollPeriodService.startMany(actor, input);
    refresh();
    return result;
  });
}

export async function cancelRunAction(input) {
  return runAction(async (actor) => {
    const result = await payrollPeriodService.cancel(actor, input);
    refresh();
    return result;
  });
}

export async function excludeLineAction(input) {
  return runAction(async (actor) => {
    const result = await payrollReviewService.exclude(actor, input);
    refresh();
    return result;
  });
}

export async function includeLineAction(input) {
  return runAction(async (actor) => {
    const result = await payrollReviewService.include(actor, input);
    refresh();
    return result;
  });
}

// Finalise is switched off (FINALISE_ENABLED): the service refuses with a plain message, which runAction returns as the action's error.
export async function finaliseRunAction(input) {
  return runAction(async (actor) => {
    const result = await payrollPeriodService.finalise(actor, input);
    refresh();
    return result;
  });
}
