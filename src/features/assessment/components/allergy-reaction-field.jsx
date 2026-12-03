"use client";

import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ALLERGY_REACTIONS, SEVERITY } from "../constants/assessment-constants";
import { CHIP_CONTROL, ChipRadio, LABEL, chipClass } from "./assessment-fields";

const SEPARATOR = "; ";
const SEVERITY_OPTIONS = SEVERITY.map((o) => ({ ...o, tone: o.value === "MILD" ? "ok" : o.value === "MODERATE" ? "warn" : "danger" }));

// The saved reaction text is the chosen common reactions and the typed text joined by "; ".
function parse(text) {
  const parts = String(text ?? "").split(";").map((p) => p.trim()).filter(Boolean);
  return { chosen: parts.filter((p) => ALLERGY_REACTIONS.includes(p)), free: parts.filter((p) => !ALLERGY_REACTIONS.includes(p)).join(SEPARATOR) };
}

// The reactions (any number of the common ones as tick choices, plus free text for anything else) and the severity (radio choice) of the allergies.
//   reaction / onReaction: the saved reaction text    severity / onSeverity: "", MILD, MODERATE or SEVERE
export function AllergyReactionField({ reaction, onReaction, severity, onSeverity }) {
  const initial = parse(reaction);
  const [chosen, setChosen] = useState(initial.chosen);
  const [free, setFree] = useState(initial.free);

  function commit(nextChosen, nextFree) {
    setChosen(nextChosen);
    setFree(nextFree);
    onReaction([...nextChosen, nextFree.trim()].filter(Boolean).join(SEPARATOR));
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className={`${LABEL} font-medium`}>Reaction</span>
        <div role="group" aria-label="Reaction" className="flex flex-wrap gap-2">
          {ALLERGY_REACTIONS.map((r) => {
            const on = chosen.includes(r);
            return (
              <label key={r} className={chipClass("danger", on)}>
                <Checkbox className={CHIP_CONTROL} checked={on} onCheckedChange={(v) => commit(v === true ? [...chosen, r] : chosen.filter((x) => x !== r), free)} />
                {r}
              </label>
            );
          })}
        </div>
        <Field className="gap-1">
          <FieldLabel htmlFor="allergy-reaction-free" className={LABEL}>Other reaction or notes (type if it is not in the list)</FieldLabel>
          <Input id="allergy-reaction-free" value={free} maxLength={200} autoComplete="off" onChange={(e) => commit(chosen, e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className={`${LABEL} font-medium`}>Severity</span>
        <ChipRadio value={severity} onChange={onSeverity} options={SEVERITY_OPTIONS} label="Severity" />
      </div>
    </div>
  );
}
