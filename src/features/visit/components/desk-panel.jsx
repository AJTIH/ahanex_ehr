"use client";

import { createContext, useContext, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarCheck, CalendarPlus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CheckInDialog } from "./check-in-dialog";

const DeskContext = createContext(null);

// Inside a DeskPanel: { close() } returns to today's list. Outside one it is null (the form then behaves as a page of its own).
export function useDesk() {
  return useContext(DeskContext);
}

// The reception desk pages: today's visited patients are shown first, with the two ways to add one. The button of this page's own flow
// opens its form in place (`children`); the other is a link to the other desk page.
//   mode: "registration" | "visit"    list: today's list (server rendered)    children: the form
//   canRegister / canRevisit: the user holds the right to open that page
//   canCheckIn: the user may book visits, so the "Appointment" button (today's held tokens, to check in) is shown
//   startOpen: the form opens at once (the page was opened with an appointment to check in)
export function DeskPanel({ mode, list, children, canRegister = true, canRevisit = true, canCheckIn = false, startOpen = false }) {
  const [open, setOpen] = useState(startOpen);
  const [appointmentsOpen, setAppointmentsOpen] = useState(false);
  const router = useRouter();

  if (open) {
    return (
      <DeskContext.Provider value={{ close: () => setOpen(false) }}>
        <div className="flex flex-col gap-4">
          {children}
        </div>
      </DeskContext.Provider>
    );
  }

  const registerButton =
    mode === "registration" ? (
      <Button type="button" onClick={() => setOpen(true)}>
        <UserPlus /> Add new registration
      </Button>
    ) : canRegister ? (
      <Button asChild variant="outline">
        <Link href="/clinic/registration">
          <UserPlus /> Add new registration
        </Link>
      </Button>
    ) : null;
  const revisitButton =
    mode === "visit" ? (
      <Button type="button" onClick={() => setOpen(true)}>
        <CalendarPlus /> Revisit
      </Button>
    ) : canRevisit ? (
      <Button asChild variant="outline">
        <Link href="/clinic/visits/new">
          <CalendarPlus /> Revisit
        </Link>
      </Button>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" className="mr-auto" onClick={() => router.back()}>
          <ArrowLeft /> Back
        </Button>
        {canCheckIn && (
          <Button type="button" variant="outline" onClick={() => setAppointmentsOpen(true)}>
            <CalendarCheck /> Appointment
          </Button>
        )}
        {registerButton}
        {revisitButton}
      </div>
      {list}
      {canCheckIn && <CheckInDialog open={appointmentsOpen} onClose={() => setAppointmentsOpen(false)} />}
    </div>
  );
}
