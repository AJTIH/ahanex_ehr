"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BedDouble, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ADMISSION_LABELS } from "@/features/consultation/constants/consultation-constants";
import { declineAdmissionRequestAction } from "../actions/ip-admission-actions";
import { paths } from "../constants/ip-admission-constants";

const dmy = (iso) => iso.split("-").reverse().join("/");
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

function DeclineDialog({ request, onClose }) {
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
        await unwrapAction(declineAdmissionRequestAction(request.id, { reason: reason.trim() }));
        notifyDeleted({ entity: "admission request", name: request.patientName, verb: "declined" });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't decline the request", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Decline the admission request</DialogTitle>
            <DialogDescription>
              {request.patientName} ({request.uhid}) · requested by {request.doctorName}. The request leaves the list; the doctor&apos;s consultation is not changed.
            </DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="declineReason" className="text-xs">Reason</FieldLabel>
            <Textarea id="declineReason" rows={3} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
            {error && <FieldError className="text-xs">{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Declining..." : "Decline request"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The admission requests the doctors raised in the consultation, urgent first. "Admit" opens the admission form filled from the request.
//   requests: ipAdmissionService.requests()    rights: { canAdmit, canDecline }
export function RequestsTable({ requests, rights }) {
  const [declining, setDeclining] = useState(null);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Patient</TableHead>
            <TableHead>Requested by</TableHead>
            <TableHead>Admission</TableHead>
            <TableHead className="max-lg:hidden">Diagnosis and reason</TableHead>
            <TableHead className="w-40" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                No admission requests waiting.
              </TableCell>
            </TableRow>
          )}
          {requests.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <span className="font-medium">{r.patientName}</span>
                <span className="block font-mono text-xs text-muted-foreground">{r.uhid}</span>
              </TableCell>
              <TableCell>
                {r.doctorName}
                <span className="block text-xs text-muted-foreground">
                  {r.visitNo} · {dmy(r.visitDate)}
                </span>
                <span className="block text-xs text-muted-foreground">{when(r.requestedAt)}</span>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1">
                  {r.priority === "URGENT" && <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive dark:text-stone-100">Urgent</Badge>}
                  <span>{ADMISSION_LABELS.type[r.admissionType] ?? r.admissionType}</span>
                </div>
                <span className="block text-xs text-muted-foreground">
                  {ADMISSION_LABELS.bed[r.bedCategory] ?? r.bedCategory}
                  {r.departmentName ? ` · ${r.departmentName}` : ""}
                  {r.expectedStayDays ? ` · about ${r.expectedStayDays} days` : ""}
                </span>
              </TableCell>
              <TableCell className="max-w-xs max-lg:hidden">
                <span className="line-clamp-1 font-medium">{r.provisionalDiagnosis ?? "—"}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{r.reason ?? ""}</span>
              </TableCell>
              <TableCell>
                <div className="flex justify-end gap-1">
                  {rights.canAdmit && (
                    <Button asChild size="sm">
                      <Link href={paths.newAdmission(r.id)}>
                        <BedDouble /> Admit
                      </Link>
                    </Button>
                  )}
                  {rights.canDecline && (
                    <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeclining(r)}>
                      <X /> Decline
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {declining && <DeclineDialog request={declining} onClose={() => setDeclining(null)} />}
    </>
  );
}
