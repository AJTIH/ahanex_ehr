import { FileSignature, ShieldAlert } from "lucide-react";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { probationCountdown, termCountdown } from "@/features/employee/rules/termRules";

export const shortDate = (day) => (day ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

// What to flag, as data (the profile draws it as chips in "At a glance"): a contract that ends (a permanent employee has none) and a probation that is not confirmed yet. `term` is
// { stage, categoryName, termEnd, status }, `probation` is probationService.get() or null.
export function employmentIndicators({ term, probation, today }) {
  const items = [];
  if (probation && probation.status !== "CONFIRMED") {
    items.push({ key: "probation", icon: ShieldAlert, label: probation.status === "OVERDUE" ? "Probation over" : "On probation", date: probation.endsOn, verb: "ends", countdown: probationCountdown(probation.endsOn, today) });
  }
  if (term?.status === "ACTIVE" && term.termEnd && term.stage !== "PERMANENT") {
    items.push({ key: "contract", icon: FileSignature, label: term.stage === "CONTRACT" ? "In contract" : (term.categoryName ?? STAGE_LABELS[term.stage] ?? "Fixed term"), date: term.termEnd, verb: "ends", countdown: termCountdown(term.termEnd, today) });
  }
  return items;
}
