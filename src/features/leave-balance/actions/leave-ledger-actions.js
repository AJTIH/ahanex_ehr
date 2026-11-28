"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";

const BALANCES = "/hr/leave/balances";
const AWAITING = "/hr/leave/awaiting";

function refresh() {
  revalidatePath(BALANCES, "layout"); // the list and every employee page under it
  revalidatePath(AWAITING);
}

export async function openingBalanceAction(employmentId, data) {
  return runAction(async (actor) => {
    await leaveLedgerService.openingBalance(actor, employmentId, data);
    refresh();
    return { ok: true };
  });
}

export async function adjustAction(employmentId, data) {
  return runAction(async (actor) => {
    await leaveLedgerService.adjust(actor, employmentId, data);
    refresh();
    return { ok: true };
  });
}

export async function carryForwardAction(employmentId, data) {
  return runAction(async (actor) => {
    const result = await leaveLedgerService.carryForward(actor, employmentId, data);
    refresh();
    return result;
  });
}

export async function lapseAwaitingAction(employmentId, data) {
  return runAction(async (actor) => {
    const result = await leaveLedgerService.lapseAwaiting(actor, employmentId, data);
    refresh();
    return result;
  });
}
