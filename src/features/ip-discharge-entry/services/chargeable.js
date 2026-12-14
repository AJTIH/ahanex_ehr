import "server-only";
import { db } from "@/lib/db/mysql";
import * as ipDischargeEntryRepository from "@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository";

// Whether charges (services, visits, surgeries, tests, medicines) can still be added or cancelled on an admission: while the patient is admitted, and after the
// discharge entry until the discharge bill is made. Once the bill is made everything locks. Room rent is not covered: it is finished at the discharge entry.
export async function chargeable(admission, conn = db) {
  if (admission.status === "ADMITTED") return true;
  if (admission.status !== "DISCHARGED") return false;
  const entry = await ipDischargeEntryRepository.getLive(admission.id, conn);
  return Boolean(entry) && entry.billingStatus === "PENDING";
}
