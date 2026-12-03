import { CLEARANCES, SUMMARY_FIELDS } from "../constants/discharge-constants.js";

// Pure rules of a discharge: what is still missing from the summary, which clearances the discharge needs and what stops it being completed.

// The required sections that are still empty (for the doctor's approval).
export function missingSummary(discharge) {
  return SUMMARY_FIELDS.filter((f) => f.required && !String(discharge[f.name] ?? "").trim()).map((f) => f.label);
}

// The clearances this admission needs: nursing, pharmacy and billing always, insurance when the payment is not cash. Belongings are never required.
export function requiredClearances(insuranceType) {
  return CLEARANCES.filter((c) => c.required || (c.kind === "INSURANCE" && insuranceType !== "CASH")).map((c) => c.kind);
}

export function missingClearances(insuranceType, given) {
  const have = new Set(given);
  return requiredClearances(insuranceType).filter((k) => !have.has(k));
}

// What stands between the account and a billing clearance: money owed, a credit that should be given back, a deposit still held. Amounts are paise.
export function billingBlockers(paise) {
  const out = [];
  if (paise.balance > 0) out.push("money is still owed");
  if (paise.balance < 0) out.push("the patient has a credit that is not refunded");
  if (paise.depositHeld > 0) out.push("a security deposit is still held");
  return out;
}
