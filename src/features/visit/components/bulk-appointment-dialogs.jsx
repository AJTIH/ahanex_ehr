"use client";

import { useState, useTransition } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cancelAppointmentsAction, transferAppointmentsAction } from "../actions/visit-actions";

const plural = (n) => (n === 1 ? "appointment" : "appointments");

// Cancels the selected held appointments together ("delete"). Their tokens or times are free again. Real visits cannot be selected.
export function BulkCancelDialog({ ids, open, onClose, onDone }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);

  function close() {
    setReason("");
    setError(null);
    onClose();
  }

  function confirm() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(cancelAppointmentsAction({ ids, reason }));
        notifyDeleted({ entity: plural(ids.length), name: `${ids.length} ${plural(ids.length)}`, verb: "cancelled" });
        setReason("");
        onDone();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't cancel the appointments", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel {ids.length} {plural(ids.length)}?</DialogTitle>
          <DialogDescription>The selected tokens or times become free again. Registered visits are never affected.</DialogDescription>
        </DialogHeader>
        <Field className="gap-1">
          <FieldLabel htmlFor="bulk-cancel-reason" className="text-xs after:ml-0.5 after:text-destructive after:content-['*']">Reason</FieldLabel>
          <Input id="bulk-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" autoFocus />
        </Field>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>Keep them</Button>
          <Button type="button" variant="destructive" onClick={confirm} disabled={pending || !online || reason.trim().length < 3}>{pending ? "Cancelling..." : "Cancel appointments"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Moves the selected held appointments to a doctor (of the same or another speciality) and session of the same day. Each takes the next free token
// or time of the target session; if there are too few free, nothing moves.   specialities: the board's list, so the free counts are shown.
export function TransferDialog({ ids, open, specialities, onClose, onDone }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [doctorId, setDoctorId] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [error, setError] = useState(null);

  const doctors = specialities.flatMap((spec) => spec.doctors.map((d) => ({ ...d, speciality: spec.name })));
  const doctor = doctors.find((d) => String(d.id) === doctorId);
  const sessions = (doctor?.sessions ?? []).filter((s) => !s.closed);
  const session = sessions.find((s) => String(s.sessionId) === sessionId);
  const freeCount = session ? (session.mode === "TOKEN" ? session.tokensLeft : session.slotsLeft) : 0;

  function close() {
    setDoctorId("");
    setSessionId("");
    setError(null);
    onClose();
  }

  function confirm() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(transferAppointmentsAction({ ids, doctorId: Number(doctorId), sessionId: Number(sessionId) }));
        notifySaved({ entity: "transfer", name: `${ids.length} ${plural(ids.length)} to ${doctor.name}`, isEdit: false });
        setDoctorId("");
        setSessionId("");
        onDone();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't transfer the appointments", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Transfer {ids.length} {plural(ids.length)}</DialogTitle>
          <DialogDescription>To a doctor of the same or another speciality, on the same day. Each takes the next free token or time, in order.</DialogDescription>
        </DialogHeader>
        <Field className="gap-1">
          <FieldLabel htmlFor="transfer-doctor" className="text-xs">Doctor</FieldLabel>
          <Select value={doctorId} onValueChange={(v) => { setDoctorId(v); setSessionId(""); }}>
            <SelectTrigger id="transfer-doctor" className="w-full">
              <SelectValue placeholder="Choose the doctor" />
            </SelectTrigger>
            <SelectContent>
              {specialities.map((spec) => (
                <SelectGroup key={spec.name}>
                  <SelectLabel>{spec.name}</SelectLabel>
                  {spec.doctors.map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="transfer-session" className="text-xs">Session</FieldLabel>
          <Select value={sessionId} onValueChange={setSessionId} disabled={!doctor}>
            <SelectTrigger id="transfer-session" className="w-full">
              <SelectValue placeholder={doctor && sessions.length === 0 ? "Not sitting on this day" : "Choose the session"} />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((s) => (
                <SelectItem key={s.sessionId} value={String(s.sessionId)}>
                  {s.name} {s.startTime}–{s.endTime} · {s.mode === "TOKEN" ? `${s.tokensLeft} tokens free` : `${s.slotsLeft} times free`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {session && freeCount < ids.length && <p className="text-sm text-chart-5">Only {freeCount} free: choose a session with at least {ids.length}.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>Close</Button>
          <Button type="button" onClick={confirm} disabled={!session || freeCount < ids.length || pending || !online}>{pending ? "Transferring..." : "Transfer"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
