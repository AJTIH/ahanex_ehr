"use client";

import { Badge } from "@/components/ui/badge";
import { useAssessmentLive } from "./assessment-live";

// The chips of the patient header that follow the form: the allergy status, the abnormal vital signs and the fall risk.
export function AssessmentBannerChips() {
  const live = useAssessmentLive();
  const chips = [];
  if (live.allergyState === "PRESENT") chips.push(["Allergy", "bg-destructive/15 text-destructive dark:text-stone-100"]);
  else if (live.allergyState === "NONE") chips.push(["No known allergies", "bg-chart-2/15 text-chart-2"]);
  else chips.push(["Allergy not recorded", "bg-chart-3/15 text-chart-3"]);
  if (live.flags.length) chips.push([`${live.flags.length} abnormal vital${live.flags.length === 1 ? "" : "s"}`, "bg-destructive/15 text-destructive dark:text-stone-100"]);
  if (live.fallRisk === "HIGH") chips.push(["High fall risk", "bg-destructive/15 text-destructive dark:text-stone-100"]);
  if (live.needsAttention) chips.push(["Needs attention", "bg-destructive/15 text-destructive dark:text-stone-100"]);
  return chips.map(([text, cls]) => <Badge key={text} variant="outline" className={`border-transparent ${cls}`}>{text}</Badge>);
}
