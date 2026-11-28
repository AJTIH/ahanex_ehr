"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { wageService } from "@/features/wage/services/wageService";

// Controllers only: authenticate (runAction), call ONE service function, refresh the screens. The service checks both keys, the scope and the rules.
function refresh(employeeId) {
  revalidatePath("/hr/wages");
  revalidatePath(`/hr/wages/${employeeId}`);
}

export async function addPayLineAction(employeeId, data) {
  return runAction(async (actor) => {
    const result = await wageService.addLine(actor, employeeId, data);
    refresh(result.employeeId);
    return result;
  });
}

export async function changePayLineAction(lineId, data) {
  return runAction(async (actor) => {
    const result = await wageService.changeLine(actor, lineId, data);
    refresh(result.employeeId);
    return result;
  });
}

export async function endPayLineAction(lineId, data) {
  return runAction(async (actor) => {
    const result = await wageService.endLine(actor, lineId, data);
    refresh(result.employeeId);
    return result;
  });
}

export async function voidPayLineAction(lineId) {
  return runAction(async (actor) => {
    const result = await wageService.voidLine(actor, lineId);
    refresh(result.employeeId);
    return result;
  });
}

export async function copyPayLinesAction(employeeId) {
  return runAction(async (actor) => {
    const result = await wageService.copyFromPreviousTerm(actor, employeeId);
    refresh(result.employeeId);
    return result;
  });
}
