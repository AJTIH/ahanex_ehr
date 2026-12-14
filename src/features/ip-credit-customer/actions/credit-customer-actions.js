"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { creditCustomerService } from "@/features/ip-credit-customer/services/creditCustomerService";

const refresh = () => revalidatePath("/settings/ip/credit-customers");

export async function createCreditCustomerAction(data) {
  return runAction(async (actor) => {
    const result = await creditCustomerService.create(actor, data);
    refresh();
    return result;
  });
}

export async function updateCreditCustomerAction(id, data) {
  return runAction(async (actor) => {
    const result = await creditCustomerService.update(actor, id, data);
    refresh();
    return result;
  });
}

export async function setCreditCustomerActiveAction(id, isActive) {
  return runAction(async (actor) => {
    const result = await creditCustomerService.setActive(actor, id, isActive);
    refresh();
    return result;
  });
}
