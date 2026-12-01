"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Hash, Clock } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { checkInAppointmentsAction } from "../actions/visit-actions";

export const dmy = (iso) => iso.split("-").reverse().join("/");
export const appointmentWhen = (a) => (a.bookingMode === "TOKEN" ? `Token ${a.tokenNo}` : `${a.slotStart} – ${a.slotEnd}`);

// Where an appointment is checked in: a person who is not registered yet goes to New registration, a returning patient to Visit registration (Revisit).
export const checkInPath = (a) => (a.patientId ? `/clinic/visits/new?appointment=${a.id}` : `/clinic/registration?appointment=${a.id}`);

// The "Appointment" button's list: today's held appointments. Choosing one opens the right screen (registration or Revisit) with the doctor, session
// and token or time already filled in; the visit then keeps that token.
export function CheckInDialog({ open, onClose }) {
  const router = useRouter();
  const [state, setState] = useState({ loading: true, items: [], error: null });
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    unwrapAction(checkInAppointmentsAction())
      .then((items) => !cancelled && setState({ loading: false, items, error: null }))
      .catch((error) => !cancelled && setState({ loading: false, items: [], error: error?.message ?? "Could not load the appointments." }));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () => state.items.filter((a) => !needle || [a.name, a.mobileNo, a.uhid, a.doctorName].some((v) => String(v ?? "").toLowerCase().includes(needle))),
    [state.items, needle],
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Appointments</DialogTitle>
          <DialogDescription>Today&apos;s held tokens and times. Choose one to register or check in the patient with that token.</DialogDescription>
        </DialogHeader>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, mobile, UHID or doctor" aria-label="Search appointments" autoComplete="off" />
        {state.loading && <Skeleton className="h-24 w-full" />}
        {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
        {!state.loading && !state.error && shown.length === 0 && <p className="text-sm text-muted-foreground">{state.items.length === 0 ? "No appointments are waiting today." : "No appointment matches."}</p>}
        {shown.length > 0 && (
          <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto" aria-label="Appointments">
            {shown.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => router.push(checkInPath(a))}
                  className="flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{a.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {a.mobileNo} · {a.doctorName} · {a.sessionName}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="flex items-center gap-1 text-xs tabular-nums">
                      {a.bookingMode === "TOKEN" ? <Hash className="size-3" /> : <Clock className="size-3" />}
                      {appointmentWhen(a)}
                    </span>
                    {a.uhid ? <Badge variant="outline" className="border-transparent bg-chart-1/15 font-mono text-chart-1">{a.uhid}</Badge> : <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">New</Badge>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

// The note above a form that checks in an appointment: which one, and that its token or time is kept. `onDetach` drops it (a normal booking then).
export function CheckInBanner({ appointment, onDetach }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-chart-2/40 bg-chart-2/10 px-3 py-2 text-sm">
      <p>
        Checking in the appointment: <span className="font-medium">{appointment.doctorName}</span> · {appointment.sessionName} · <span className="font-semibold">{appointmentWhen(appointment)}</span> on {dmy(appointment.visitDate)}. The token or time is kept.
      </p>
      {onDetach && (
        <button type="button" className="text-xs underline underline-offset-2 hover:no-underline" onClick={onDetach}>
          Don&apos;t use the appointment
        </button>
      )}
    </div>
  );
}
