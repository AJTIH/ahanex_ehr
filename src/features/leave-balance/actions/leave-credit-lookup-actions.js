"use server";

import { runAction } from "@/lib/auth/run-action";
import { leaveCreditLookupService } from "@/features/leave-balance/services/leaveCreditLookupService";

// Reads only: resolves the Emp No typed on Process credits to the employment the run works on.
export async function findCreditEmployeeAction(empNo) {
  return runAction((actor) => leaveCreditLookupService.findByEmpNo(actor, empNo));
}
