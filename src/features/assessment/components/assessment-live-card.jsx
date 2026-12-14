"use client";

import { AlertTriangle, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { FALL_RISK } from "../constants/assessment-constants";
import { useAssessmentLive } from "./assessment-live";

const FLAG_LABEL = { LOW: "low", HIGH: "high" };

// The live card beside the form: how far the assessment is, the allergies, the abnormal vital signs and the fall risk, following the form as the nurse types.
//   earlier: the allergies recorded at an earlier visit (shown while this visit has none of its own)
export function AssessmentLiveCard({ earlier = null }) {
  const live = useAssessmentLive();
  const percent = live.total ? Math.round((live.doneCount / live.total) * 100) : 0;
  const present = live.allergyState === "PRESENT";
  const tone = present ? "border-destructive/50 bg-destructive/10 text-destructive dark:border-stone-100/50 dark:text-stone-100" : live.allergyState === "NONE" ? "border-chart-2/50 bg-chart-2/10 text-chart-2" : "border-chart-3/50 bg-chart-3/10 text-chart-3";

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>This assessment</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Sections filled</span>
            <span className="font-medium tabular-nums">{live.doneCount} of {live.total}</span>
          </div>
          <Progress value={percent} aria-label="Sections filled" />
        </div>

        <div role="status" className={`rounded-md border px-3 py-2 text-sm ${tone}`}>
          <span className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            {present ? "Allergies" : live.allergyState === "NONE" ? "No known allergies" : "Allergy status not recorded"}
          </span>
          {present && (
            <ul className="mt-1 flex flex-col gap-0.5">
              {live.allergyLines.map((l) => <li key={l}>{l}</li>)}
            </ul>
          )}
          {!present && earlier && (
            <ul className="mt-1 flex flex-col gap-0.5 font-medium">
              <li className="text-xs uppercase">Recorded earlier</li>
              {earlier.lines.map((l) => <li key={l}>{l}</li>)}
              {earlier.reaction && <li className="text-xs font-normal">{earlier.reaction}</li>}
            </ul>
          )}
        </div>

        {live.flags.length > 0 ? (
          <div role="status" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive dark:border-stone-100/50 dark:text-stone-100">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>Abnormal: {live.flags.map((f) => `${f.label} ${FLAG_LABEL[f.flag]}`).join(", ")}.</span>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{live.vitalsCount > 0 ? "All the vital signs entered are within the limits." : "No vital signs entered yet."}</p>
        )}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">BMI</dt>
            <dd className="font-medium tabular-nums">{live.bmi ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Pain score</dt>
            <dd className="font-medium tabular-nums">{live.painScore ?? "—"}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-xs text-muted-foreground">Fall risk</dt>
            <dd className="font-medium">{live.fallRisk ? `${FALL_RISK.find((o) => o.value === live.fallRisk)?.label ?? live.fallRisk} · ${live.fallCount} of 4` : "—"}</dd>
          </div>
        </dl>
        {live.needsAttention && <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-semibold text-destructive dark:text-stone-100">Immediate attention required</p>}
      </CardContent>
    </Card>
  );
}
