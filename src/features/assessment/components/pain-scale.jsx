"use client";

import { Controller } from "react-hook-form";
import { PAIN_FACES } from "../constants/assessment-constants";
import { LABEL } from "./assessment-fields";

const toneFor = (score) => (score <= 3 ? "bg-chart-2/15 text-chart-2" : score <= 6 ? "bg-chart-3/20 text-chart-3" : "bg-destructive/15 text-destructive dark:text-stone-100");

// The 0-10 pain score as faces: tap a face to set the score (tap it again to clear). `name` is the form field holding the score as text.
export function PainScale({ control, name = "painScore" }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => {
        const chosen = field.value === "" || field.value == null ? null : Number(field.value);
        const face = chosen === null ? null : PAIN_FACES[chosen];
        return (
          <div className="flex flex-col gap-1.5">
            <span className={`${LABEL} font-medium`}>
              Pain score (0–10){face ? <span className="ml-2 text-muted-foreground">{chosen} · {face.label}</span> : null}
            </span>
            <div role="radiogroup" aria-label="Pain score" className="flex flex-wrap gap-1.5">
              {PAIN_FACES.map((f) => {
                const on = chosen === f.score;
                return (
                  <button
                    key={f.score}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={`${f.score}, ${f.label}`}
                    title={`${f.score} · ${f.label}`}
                    onClick={() => field.onChange(on ? "" : String(f.score))}
                    className={`flex w-12 flex-col items-center rounded-md py-1 text-xs transition-colors ${toneFor(f.score)} ${on ? "font-bold ring-2 ring-foreground/60" : "opacity-70 hover:opacity-100"}`}
                  >
                    <span className="text-xl leading-none" aria-hidden="true">{f.emoji}</span>
                    {f.score}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }}
    />
  );
}
