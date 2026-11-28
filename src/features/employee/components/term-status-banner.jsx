import { CalendarClock, FileSignature, ShieldAlert } from "lucide-react";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { probationCountdown, termCountdown } from "@/features/employee/rules/termRules";
import { toneOf } from "./status-tone";

function Line({ icon: Icon, title, detail, countdown }) {
  const tone = toneOf(countdown?.tone);
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 ${tone.box}`}>
      <Icon aria-hidden="true" className={`size-5 shrink-0 ${tone.text}`} />
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </div>
      {countdown && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tone.solid}`}>{countdown.text}</span>}
    </div>
  );
}

// The entry screen's preview of what a new joiner will be: "Will be in Contract - ends ..." and "Will be on probation - ends ...", each in a color.
// (The profile shows small labels in "At a glance", see employment-indicators.jsx; the employee screen shows the Contract / Probation cards.)
//   term       { stage, categoryName, termStart, termEnd }   the current term (termEnd null = no end)
//   probation  { status: IN_PROGRESS | OVERDUE | CONFIRMED, startedOn, endsOn } or null
//   today      campus day 'YYYY-MM-DD'
//   preview    true on the entry screen: the wording says "will" because nothing is saved yet
// Renders nothing when there is nothing to warn about (a permanent employee whose probation is over).
export function TermStatusBanner({ term = null, probation = null, today, preview = false }) {
  const onProbation = probation && probation.status !== "CONFIRMED";
  const inContract = term?.termEnd && term.stage !== "PERMANENT";
  if (!onProbation && !inContract) return null;

  const termCount = inContract ? termCountdown(term.termEnd, today) : null;
  const probCount = onProbation ? probationCountdown(probation.endsOn, today) : null;
  const stageLabel = term?.stage ? (STAGE_LABELS[term.stage] ?? term.stage) : null;

  return (
    <section aria-label="Contract and probation status" className="flex flex-col gap-2">
      {onProbation && (
        <Line
          icon={ShieldAlert}
          title={preview ? "Will be on probation" : probation.status === "OVERDUE" ? "Probation period over - not confirmed yet" : "In probation period"}
          detail={`${probation.startedOn} to ${probation.endsOn}${preview ? "" : ` · confirmation due ${probation.endsOn}`}`}
          countdown={preview ? null : probCount}
        />
      )}
      {inContract && (
        <Line
          icon={term.stage === "CONTRACT" ? FileSignature : CalendarClock}
          title={`${preview ? "Will be in" : "In"} ${term.categoryName ? `${term.categoryName}${stageLabel && stageLabel !== term.categoryName ? ` (${stageLabel})` : ""}` : (stageLabel ?? "a fixed term")}`}
          detail={`${term.termStart ? `${term.termStart} to ` : "Ends "}${term.termEnd} · ${term.stage === "CONTRACT" ? "contract due for renewal" : "term due"} ${term.termEnd}`}
          countdown={preview ? null : termCount}
        />
      )}
    </section>
  );
}
