"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { feeService } from "@/features/consultation-fee/services/feeService";

export async function setFeeAction(data) {
  return runAction(async (actor) => {
    const result = await feeService.set(actor, data);
    revalidatePath("/settings/clinic/fees");
    return result;
  });
}
