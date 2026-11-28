"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { rosterService } from "@/features/roster/services/rosterService";

const ROSTER = "/hr/roster";

// Server Actions of the duty roster: thin controllers (authenticate, call the service, refresh the page). The service decides rights,
// the lock, the stale-save token and writes the audit row.

export async function saveRosterAction(data) {
  return runAction(async (actor) => {
    const result = await rosterService.save(actor, data);
    revalidatePath(ROSTER);
    return result;
  });
}

export async function publishRosterAction(data) {
  return runAction(async (actor) => {
    const result = await rosterService.publish(actor, data);
    revalidatePath(ROSTER);
    return result;
  });
}

// data.dryRun = true only counts what a copy would fill (nothing is written, nothing to refresh).
export async function copyPreviousMonthAction(data) {
  return runAction(async (actor) => {
    const result = await rosterService.copyPreviousMonth(actor, data);
    if (!data?.dryRun) revalidatePath(ROSTER);
    return result;
  });
}
