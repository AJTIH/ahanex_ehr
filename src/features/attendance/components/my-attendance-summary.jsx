import { Card, CardContent } from "@/components/ui/card";

// The month in numbers, from the same engine as the day list. `summary` is { present, lateWithinGrace, lateWithoutReason, earlyGoing, missedPunch,
// absent, workedOnOff, graceUsed, graceMonthLimit, deductionDays, leaveDays (text, "1.5"), unauthorised }. Grace used is shown as "45 of 90 min" so an employee can
// see how much is left. Leave is the days of APPROVED leave; Unauthorised (shown only when there is one) is the absent days not put right in time (code UA).
function Tile({ label, value, note, tone, testId }) {
  return (
    <Card size="sm" data-testid={testId}>
      <CardContent className="flex flex-col gap-0.5">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

export function MyAttendanceSummary({ summary }) {
  const deductions = Number(summary.deductionDays) || 0;
  const unauthorised = (Number(summary.unauthorised) || 0) + (Number(summary.missedUnauthorised) || 0); // absent days and missed punches not put right in time
  return (
    <section aria-label="This month in numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Tile testId="tile-present" label="Present" value={summary.present} />
      <Tile
        testId="tile-grace"
        label="Late within grace"
        value={summary.lateWithinGrace}
        note={`Grace used ${summary.graceUsed} of ${summary.graceMonthLimit} min`}
      />
      <Tile testId="tile-late" label="Late without valid reason" value={summary.lateWithoutReason} tone={summary.lateWithoutReason > 0 ? "text-chart-3" : ""} />
      <Tile testId="tile-early" label="Early going" value={summary.earlyGoing} tone={summary.earlyGoing > 0 ? "text-chart-3" : ""} />
      <Tile testId="tile-missed" label="Missed punch" value={summary.missedPunch} tone={summary.missedPunch > 0 ? "text-destructive" : ""} />
      <Tile testId="tile-absent" label="Absent" value={summary.absent} tone={summary.absent > 0 ? "text-destructive" : ""} />
      <Tile testId="tile-leave" label="Leave" value={summary.leaveDays ?? "0.0"} note="days of approved leave" />
      {unauthorised > 0 && <Tile testId="tile-unauthorised" label="Unauthorised" value={unauthorised} note="days not put right in time (UA)" tone="text-destructive" />}
      {deductions > 0 && <Tile testId="tile-deductions" label="Half-day deductions" value={deductions} note={deductions === 1 ? "1 day in all" : `${deductions} days in all`} tone="text-destructive" />}
    </section>
  );
}
