import Link from "next/link";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StartRunDialog } from "./start-run-dialog";

// The Open month of one department: what blocks the run (each with its count and a link to the screen that clears it), what only deserves a look (warnings) and
// "Start run", disabled while anything blocks or when the user may not run. `precheck` is null for a month that has not ended.
export function PayrollPrecheckPanel({ precheck, canRun, runnable, departmentId, departmentName, month, monthText }) {
  const blockers = precheck?.blockers ?? [];
  const warnings = precheck?.warnings ?? [];
  const startDisabled = !runnable || blockers.length > 0 || !canRun;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pre-check for {monthText}</CardTitle>
        <CardDescription>
          {!runnable
            ? "Payroll can be run only after the month has ended."
            : blockers.length > 0
              ? "Clear these before the run can start. Each link opens the screen that clears it."
              : "Nothing blocks the run."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {blockers.length > 0 && (
          <section aria-label="Blockers" className="flex flex-col gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-destructive">
              <CircleAlert className="size-4" aria-hidden="true" /> Blockers
            </h3>
            <ul className="flex flex-col divide-y rounded-md border">
              {blockers.map((blocker) => (
                <li key={blocker.code} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <Link href={blocker.href} className="underline-offset-4 hover:underline">{blocker.label}</Link>
                  <Badge variant="destructive" aria-label={`${blocker.count} to clear`}>{blocker.count}</Badge>
                </li>
              ))}
            </ul>
          </section>
        )}

        {warnings.length > 0 && (
          <section aria-label="Warnings" className="flex flex-col gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-chart-3">
              <TriangleAlert className="size-4" aria-hidden="true" /> Warnings (the run can still start)
            </h3>
            <ul className="flex flex-col divide-y rounded-md border">
              {warnings.map((warning) => (
                <li key={warning.code} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <Link href={warning.href} className="underline-offset-4 hover:underline">{warning.label}</Link>
                  <Badge variant="outline" aria-label={`${warning.count} to look at`}>{warning.count}</Badge>
                </li>
              ))}
            </ul>
          </section>
        )}

        {runnable && blockers.length === 0 && warnings.length === 0 && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CircleCheck className="size-4 text-chart-2" aria-hidden="true" /> No blockers and no warnings.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <StartRunDialog departmentId={departmentId} departmentName={departmentName} month={month} monthText={monthText} disabled={startDisabled} />
          {runnable && blockers.length === 0 && !canRun && <p className="text-xs text-muted-foreground">Starting a run needs the Payroll run right.</p>}
        </div>
      </CardContent>
    </Card>
  );
}
