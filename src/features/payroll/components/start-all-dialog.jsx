"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { startManyAction } from "../actions/payroll-actions";

const FALLBACK_NAME = "Department"; // the result carries ids only; a department the screen does not know is still listed

// Splits the answer of startManyAction into the groups the dialog shows. A failed or not-tried department is ALSO in `skipped` (with the same reason): it is shown
// under Failed / Not tried and taken out of Skipped, so every department is listed once.
function groupsOf(result) {
  const failed = result.failed ?? [];
  const failedIds = new Set(failed.map((entry) => Number(entry.departmentId)));
  const notTriedIds = new Set((result.notTried ?? []).map(Number));
  const skippedAll = result.skipped ?? [];
  const reasons = new Map(skippedAll.map((entry) => [Number(entry.departmentId), entry.reason]));
  return {
    started: result.started ?? [],
    blocked: result.blocked ?? [],
    skipped: skippedAll.filter((entry) => !failedIds.has(Number(entry.departmentId)) && !notTriedIds.has(Number(entry.departmentId))),
    failed,
    notTried: [...notTriedIds].map((id) => ({ departmentId: id, reason: reasons.get(id) ?? null })),
  };
}

function Group({ label, count, children }) {
  return (
    <section aria-label={label} className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        {label} <Badge variant="outline">{count}</Badge>
      </h3>
      <ul className="flex flex-col divide-y rounded-md border">{count === 0 ? <li className="px-3 py-2 text-sm text-muted-foreground">None</li> : children}</ul>
    </section>
  );
}

// "Start all clean departments" for the organization and month (or for the chosen department, with the departments below it when `includeChildren`). A confirmation
// first; the server starts every department that pays someone and has nothing to clear, ONE AT A TIME and each in its own transaction, so a blocked or failing
// department never undoes or stops the others. The answer is listed in a dialog: Started, Blocked (with the pre-check's own labels and counts), Skipped (with the
// reason), and Failed / Not tried only when something unexpected happened. `names` is a Map of department id -> name; `hrefOf(departmentId)` is the address of the
// department's own page (its pre-check or its run). `disabled` comes from the screen (no PAYROLL.RUN right).
export function StartAllDialog({ organizationId, organizationName, departmentId = null, departmentName, includeChildren = false, month, monthText, names, hrefOf, disabled = false }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const withChildren = Boolean(departmentId) && includeChildren;
  const scope =
    departmentId == null
      ? `every department of ${organizationName} that you may run`
      : withChildren
        ? `${departmentName} and the departments below it`
        : `${departmentName} only`;
  const nameOf = (id) => names.get(Number(id)) ?? FALLBACK_NAME;

  function onOpenChange(next) {
    setOpen(next);
    if (!next) setError(null);
  }

  async function confirm(event) {
    event.preventDefault(); // keep the confirmation open until the server has answered
    setError(null);
    setPending(true);
    try {
      const outcome = await unwrapAction(startManyAction({ organizationId, departmentId: departmentId ?? null, includeChildren: withChildren, month }));
      setOpen(false);
      setResult(outcome ?? { started: [], blocked: [], skipped: [] });
    } catch (caught) {
      const message = caught?.message ?? "Something went wrong. Try again.";
      setError(message);
      notifyError("Couldn't start the departments", message);
    } finally {
      setPending(false);
    }
  }

  const groups = result ? groupsOf(result) : null;
  const total = groups ? groups.started.length + groups.blocked.length + groups.skipped.length + groups.failed.length + groups.notTried.length : 0;
  const summary = groups
    ? [
        `${groups.started.length} started`,
        `${groups.blocked.length} blocked`,
        `${groups.skipped.length} skipped`,
        ...(groups.failed.length > 0 ? [`${groups.failed.length} failed`] : []),
        ...(groups.notTried.length > 0 ? [`${groups.notTried.length} not tried`] : []),
      ].join(", ")
    : "";
  const departmentLink = (id) => (
    <Link href={hrefOf(id)} className="font-medium underline-offset-4 hover:underline">
      {nameOf(id)}
    </Link>
  );
  const withReason = (entry) => (
    <li key={entry.departmentId} className="flex flex-col gap-0.5 px-3 py-2 text-sm">
      {departmentLink(entry.departmentId)}
      {entry.reason && <span className="text-xs text-muted-foreground">{entry.reason}</span>}
    </li>
  );

  return (
    <>
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogTrigger asChild>
          <Button type="button" disabled={disabled}>Start all clean departments</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start all clean departments for {monthText}?</AlertDialogTitle>
            <AlertDialogDescription>
              This starts the payroll run for {scope}. A department that pays someone and has nothing to clear is locked for the month and starts calculating; the others stay open and are
              listed afterwards. Departments are started one at a time, and one that cannot start never stops the rest.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {!online && <p className="text-xs text-muted-foreground">You are offline. Starting payroll runs needs a connection.</p>}
          <AlertDialogFooter>
            <AlertDialogCancel>Close</AlertDialogCancel>
            <AlertDialogAction onClick={confirm} disabled={pending || !online}>{pending ? "Starting..." : "Start all clean departments"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={result !== null} onOpenChange={(next) => !next && setResult(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Payroll for {monthText}</DialogTitle>
            <DialogDescription>{total === 0 ? "No department was found to start." : summary}</DialogDescription>
          </DialogHeader>
          {groups && total > 0 && (
            <div className="flex flex-col gap-4">
              <Group label="Started" count={groups.started.length}>
                {groups.started.map((entry) => (
                  <li key={entry.departmentId} className="px-3 py-2 text-sm">
                    {departmentLink(entry.departmentId)}
                  </li>
                ))}
              </Group>
              <Group label="Blocked" count={groups.blocked.length}>
                {groups.blocked.map((entry) => (
                  <li key={entry.departmentId} className="flex flex-col gap-1 px-3 py-2 text-sm">
                    {departmentLink(entry.departmentId)}
                    <ul aria-label={`What blocks ${nameOf(entry.departmentId)}`} className="flex flex-col gap-1">
                      {entry.blockers.map((blocker) => (
                        <li key={blocker.code} className="flex items-center justify-between gap-3 text-xs">
                          <Link href={blocker.href} className="underline-offset-4 hover:underline">{blocker.label}</Link>
                          <Badge variant="destructive" aria-label={`${blocker.count} to clear`}>{blocker.count}</Badge>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </Group>
              <Group label="Skipped" count={groups.skipped.length}>{groups.skipped.map(withReason)}</Group>
              {groups.failed.length > 0 && <Group label="Failed" count={groups.failed.length}>{groups.failed.map(withReason)}</Group>}
              {groups.notTried.length > 0 && <Group label="Not tried" count={groups.notTried.length}>{groups.notTried.map(withReason)}</Group>}
            </div>
          )}
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>
    </>
  );
}
