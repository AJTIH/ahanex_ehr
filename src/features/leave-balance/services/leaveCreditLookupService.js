import "server-only";
import { z } from "zod";
import { requireScope } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import * as lookupRepository from "@/features/leave-balance/repositories/leaveCreditLookupRepository";

// Process credits "one employee" scope: turns the Emp No HR types into the employment the run works on. Read only; HR.LEAVE.PROCESS with
// its data scope, so an employee outside the caller's scope is "not found" exactly like one that does not exist.
const PROCESS = "HR.LEAVE.PROCESS";
const NOT_A_NUMBER = "Enter the Emp No as a number.";
const NOT_FOUND = "No employee with this Emp No in the part of the campus you can process.";

const empNoSchema = z.coerce.number({ message: NOT_A_NUMBER }).int(NOT_A_NUMBER).positive(NOT_A_NUMBER).max(Number.MAX_SAFE_INTEGER, NOT_A_NUMBER);

export const leaveCreditLookupService = {
  //   -> { employmentId, empNo, fullName }
  async findByEmpNo(actor, input) {
    if (!actor) throw errors.unauthenticated();
    const scope = await requireScope(actor, PROCESS);
    const parsed = empNoSchema.safeParse(String(input ?? "").trim());
    if (!parsed.success) throw errors.validation(NOT_A_NUMBER, { empNo: [NOT_A_NUMBER] });
    const found = await lookupRepository.findEmploymentByEmpNo(actor.activeCampusId, parsed.data, { scope, user: actor });
    if (!found) throw errors.validation(NOT_FOUND, { empNo: [NOT_FOUND] });
    return found;
  },
};
