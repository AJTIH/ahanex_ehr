"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

export const POLL_MS = 5000;
const WORKING = new Set(["QUEUED", "RUNNING"]);

// Whether the screen should keep refreshing: the job is queued or calculating, or a cancel is waiting for the job to stop.
export const isWorking = ({ jobState, cancelRequested }) => WORKING.has(jobState) || Boolean(cancelRequested);

// The Locked month's job: "Calculating n of N" while it works (the server page is refreshed every 5 seconds, nothing is read in the browser), the
// job's own sentence when it FAILED (HR can Cancel the run, fix the cause and start again), "Cancelling..." while a cancel waits for the job.
// No amount here.
export function PayrollRunStatus({ jobState, progress, jobError, cancelRequested }) {
  const router = useRouter();
  const working = isWorking({ jobState, cancelRequested });

  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [working, router]);

  const done = Number(progress?.done ?? 0);
  const total = Number(progress?.total ?? 0);
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  if (cancelRequested) {
    return (
      <Card size="sm" role="status" aria-live="polite">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> Cancelling...</CardTitle>
          <CardDescription>The run stops at the next step; the month then opens again and the calculated lines are removed.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (jobState === "FAILED") {
    return (
      <Card size="sm" role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive"><CircleAlert className="size-4" aria-hidden="true" /> The calculation stopped</CardTitle>
          <CardDescription>{jobError || "The calculation could not finish."}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Cancel the run to open the month again, fix the cause and start a new run.</p>
        </CardContent>
      </Card>
    );
  }

  if (WORKING.has(jobState)) {
    return (
      <Card size="sm" role="status" aria-live="polite">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            {jobState === "QUEUED" && total === 0 ? "Waiting for the payroll job to start..." : `Calculating ${done} of ${total}`}
          </CardTitle>
          <CardDescription>The month is locked. This page refreshes itself every 5 seconds.</CardDescription>
        </CardHeader>
        <CardContent>
          <Progress value={percent} aria-label="Calculation progress" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card size="sm" role="status">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><CircleCheck className="size-4 text-chart-2" aria-hidden="true" /> Calculated {done} of {total}</CardTitle>
        <CardDescription>The month is locked. Review the lines below; exclude an employee with a reason, or cancel the run to open the month again.</CardDescription>
      </CardHeader>
    </Card>
  );
}
