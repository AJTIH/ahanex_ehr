"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Printer, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths as servicePaths } from "@/features/ip-service/constants/service-constants";
import { cancelVisitAction } from "../actions/ip-visit-actions";

const day = (date) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", dateStyle: "full" }).format(new Date(`${date}T00:00:00Z`));
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const time = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" }).format(new Date(iso));

function CancelVisitDialog({ admissionId, visit, onClose }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (reason.trim().length < 3) return setError("Give a reason.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(cancelVisitAction(admissionId, visit.id, { reason: reason.trim() }));
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't cancel the visit", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Cancel this visit?</DialogTitle>
            <DialogDescription>{visit.procedureName} · {visit.doctorName} · {formatRupees(visit.netAmount)}. It stays on the record as cancelled.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="visitCancelReason" className="text-xs">Reason</FieldLabel>
            <Textarea id="visitCancelReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Keep visit</Button>
            <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Saving..." : "Cancel visit"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Every visit in one table with the total of the standing ones on top and `action` beside it; no slip printing.
function VisitTable({ lines, rights, action, onCancel }) {
  const total = lines.filter((l) => l.status === "ACTIVE").reduce((t, l) => t + Math.round(Number(l.netAmount) * 100), 0) / 100;
  return (
    <Card size="sm">
      <CardHeader className="flex flex-wrap items-center gap-3 border-b">
        <CardTitle>Visits</CardTitle>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <p className="flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground">Total amount</span>
            <span className="text-lg font-semibold text-primary tabular-nums">{formatRupees(total)}</span>
          </p>
          {action}
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Visit type</TableHead>
              <TableHead>Doctor</TableHead>
              <TableHead className="max-md:hidden">Service #</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No visit is entered yet.</TableCell>
              </TableRow>
            )}
            {lines.map((l) => (
              <TableRow key={l.id} className={l.status === "ACTIVE" ? undefined : "text-muted-foreground"}>
                <TableCell className="text-xs whitespace-nowrap">{when(l.performedAt)}</TableCell>
                <TableCell>
                  {l.procedureName}
                  {l.status !== "ACTIVE" && <Badge variant="outline" className="ml-2">Cancelled</Badge>}
                  {l.cancelReason && <span className="block text-xs">{l.cancelReason}</span>}
                </TableCell>
                <TableCell>{l.doctorName ?? "Not stated"}</TableCell>
                <TableCell className="text-xs max-md:hidden">
                  <span className="font-mono">{l.serviceNo ?? "—"}</span>
                  <span className="block text-muted-foreground">{l.enteredBy}</span>
                </TableCell>
                <TableCell className={`text-right font-medium tabular-nums ${l.status === "ACTIVE" ? "" : "line-through"}`}>{formatRupees(l.netAmount)}</TableCell>
                <TableCell>
                  {rights.cancel && l.status === "ACTIVE" && (
                    <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel visit" title="Cancel visit" onClick={() => onCancel(l)}>
                      <X />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// The admission's visits, one block per clinic day (or one table with `asTable`).   days: [{ date, lines }]
export function PreviousVisits({ admissionId, days, rights, asTable = false, action = null }) {
  const [cancelling, setCancelling] = useState(null);
  const dialog = cancelling && <CancelVisitDialog admissionId={admissionId} visit={cancelling} onClose={() => setCancelling(null)} />;
  if (asTable) {
    return (
      <>
        <VisitTable lines={days.flatMap((d) => d.lines)} rights={rights} action={action} onCancel={setCancelling} />
        {dialog}
      </>
    );
  }
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Previous visits</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {days.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No visit is entered yet.</p>}
        {days.map((d) => (
          <section key={d.date} className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">{day(d.date)}</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Doctor</TableHead>
                  <TableHead>Visit type</TableHead>
                  <TableHead>Service #</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.lines.map((l) => (
                  <TableRow key={l.id} className={l.status === "ACTIVE" ? "" : "text-muted-foreground"}>
                    <TableCell className="whitespace-nowrap">{time(l.performedAt)}</TableCell>
                    <TableCell>{l.doctorName ?? "Not stated"}</TableCell>
                    <TableCell>
                      {l.procedureName}
                      {l.status !== "ACTIVE" && <Badge variant="outline" className="ml-2">Cancelled</Badge>}
                      {l.cancelReason && <span className="block text-xs">{l.cancelReason}</span>}
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-mono">{l.serviceNo ?? "—"}</span>
                      <span className="block text-muted-foreground">{l.enteredBy}</span>
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${l.status === "ACTIVE" ? "" : "line-through"}`}>{formatRupees(l.netAmount)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {rights.print && l.batchId && (
                          <Button asChild variant="ghost" size="icon-sm">
                            <Link href={servicePaths.slip(l.batchId)} aria-label="Print slip" title="Print slip">
                              <Printer />
                            </Link>
                          </Button>
                        )}
                        {rights.cancel && l.status === "ACTIVE" && (
                          <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel visit" title="Cancel visit" onClick={() => setCancelling(l)}>
                            <X />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        ))}
        {dialog}
      </CardContent>
    </Card>
  );
}
