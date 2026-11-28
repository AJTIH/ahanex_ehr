"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import { RULES_PAGE_PATH } from "@/features/attendance/constants/attendance-rule-constants";

// Server Actions of the Attendance rules master: thin controllers (authenticate, one service call, refresh the list). The service decides the rights.

export async function createAttendanceRuleAction(data) {
  return runAction(async (actor) => {
    const result = await attendanceRuleService.create(actor, data);
    revalidatePath(RULES_PAGE_PATH);
    return result;
  });
}

export async function updateAttendanceRuleAction(id, data) {
  return runAction(async (actor) => {
    const result = await attendanceRuleService.update(actor, id, data);
    revalidatePath(RULES_PAGE_PATH);
    return result;
  });
}
