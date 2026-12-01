"use client";

import { useState, useTransition } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cancelAppointmentAction, moveAppointmentTokenAction } from "../actions/visit-actions";

// One held appointment: change its token number inside the same doctor and session (for example 1 to 5), or cancel it (the token or time is free
// again). No patient record or visit exists for an appointment, so nothing else is touched.
//   target: { appointmentId, label, name, uhid, mobileNo, tokenNo, freeTokens } or null (freeTokens only for a token session)
export function ManageAppointmentDialog({ target, canCancel, canMove, onClose, onChanged }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState("");
  const [newToken, setNewToken] = useState("");
  const [error, setError] = useState(null);

  function close() {
    setReason("");
    setNewToken("");
    setError(null);
    onClose();
  }

  function run(work, done) {
    setError(null);
    startTransition(async () => {
      try {
        await work();
        done();
        setReason("");
        setNewToken("");
        onChanged();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't change the appointment", message);
      }
    });
  }

  const moveToken = () => run(() => unwrapAction(moveAppointmentTokenAction(target.appointmentId, { tokenNo: Number(newToken) })), () => notifySaved({ entity: "appointment", name: `${target.label} moved to token ${newToken}`, isEdit: true }));
  const cancel = () => run(() => unwrapAction(cancelAppointmentAction(target.appointmentId, { reason })), () => notifyDeleted({ entity: "appointment", name: target.label, verb: "cancelled" }));

  const free = (target?.freeTokens ?? []).filter((n) => n !== target?.tokenNo);
  return (
    <Dialog open={Boolean(target)} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        {target && (
          <>
            <DialogHeader>
              <DialogTitle>{target.label}</DialogTitle>
              <DialogDescription>
                {target.name ?? "Held appointment"}
                {target.uhid ? ` · ${target.uhid}` : ""}
                {target.mobileNo ? ` · ${target.mobileNo}` : ""}
              </DialogDescription>
            </DialogHeader>

            {canMove && target.tokenNo != null && (
              <Field className="gap-1">
                <FieldLabel htmlFor="appt-new-token" className="text-xs">Move to another token</FieldLabel>
                <div className="flex gap-2">
                  <Select value={newToken} onValueChange={setNewToken} disabled={free.length === 0}>
                    <SelectTrigger id="appt-new-token" className="flex-1">
                      <SelectValue placeholder={free.length === 0 ? "No free token" : "Choose a free token"} />
                    </SelectTrigger>
                    <SelectContent>
                      {free.map((n) => (
                        <SelectItem key={n} value={String(n)}>Token {n}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button type="button" onClick={moveToken} disabled={!newToken || pending || !online}>{pending ? "Moving..." : "Move"}</Button>
                </div>
              </Field>
            )}

            {canCancel && (
              <Field className="gap-1">
                <FieldLabel htmlFor="cancel-appt-reason" className="text-xs">Cancel this appointment: reason</FieldLabel>
                <div className="flex gap-2">
                  <Input id="cancel-appt-reason" value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" className="flex-1" />
                  <Button type="button" variant="destructive" onClick={cancel} disabled={pending || !online || reason.trim().length < 3}>{pending ? "Cancelling..." : "Cancel"}</Button>
                </div>
              </Field>
            )}

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
