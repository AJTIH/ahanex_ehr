"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Search } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { isValidMobile } from "@/features/patient/rules/patient-normalize";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { bookAppointmentAction, findPatientsForVisitAction } from "../actions/visit-actions";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

const dmy = (iso) => iso.split("-").reverse().join("/");

// What is sent with both bookings: the doctor, day and session, plus the chosen token or time. An appointment only holds the token or time:
// it creates no patient record and no visit, and takes no fee.
const slotOf = ({ doctor, session, tokenNo, slotStart }, visitDate) => ({ doctorId: doctor.id, visitDate, sessionId: session.sessionId, tokenNo, slotStart });
const slotText = ({ session, tokenNo, slotStart }) => (session.mode === "TOKEN" ? `token ${tokenNo}` : slotStart);

// Only the name and the mobile number are needed for a person who is not registered yet.
const newPersonSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the patient's name.").max(120),
  mobileNo: z.string().trim().refine((v) => isValidMobile(v), "Enter a 10 digit mobile number."),
});

function NewPerson({ pick, visitDate, onBooked }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(newPersonSchema), defaultValues: { fullName: "", mobileNo: "" } });

  function onSubmit(values) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(bookAppointmentAction({ ...slotOf(pick, visitDate), fullName: values.fullName, mobileNo: values.mobileNo }));
        notifySaved({ entity: "appointment", name: `${values.fullName} · ${slotText(pick)}`, isEdit: false });
        onBooked();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't book the appointment", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="gap-1" data-invalid={Boolean(errors.fullName)}>
          <FieldLabel htmlFor="appt-name" className={`text-xs ${REQUIRED}`}>Patient name</FieldLabel>
          <Input id="appt-name" autoComplete="off" autoFocus aria-invalid={Boolean(errors.fullName)} {...register("fullName")} />
          <FieldError className="text-xs" errors={[errors.fullName]} />
        </Field>
        <Field className="gap-1" data-invalid={Boolean(errors.mobileNo)}>
          <FieldLabel htmlFor="appt-mobile" className={`text-xs ${REQUIRED}`}>Mobile number</FieldLabel>
          <Input id="appt-mobile" inputMode="numeric" autoComplete="off" aria-invalid={Boolean(errors.mobileNo)} {...register("mobileNo")} />
          <FieldError className="text-xs" errors={[errors.mobileNo]} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">This only holds the token or time. The patient is registered and the visit is booked at the desk when they arrive.</p>
      {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
      <DialogFooter>
        <Button type="submit" disabled={pending || !online}>{pending ? "Booking..." : "Book appointment"}</Button>
      </DialogFooter>
    </form>
  );
}

function ExistingPatient({ pick, visitDate, onBooked }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [matches, setMatches] = useState([]);
  const [chosen, setChosen] = useState(null);
  const [message, setMessage] = useState(null);

  function search(event) {
    event.preventDefault();
    const q = text.trim();
    if (!q) return;
    setMessage(null);
    setMatches([]);
    setChosen(null);
    startTransition(async () => {
      try {
        const list = await unwrapAction(findPatientsForVisitAction(q));
        if (list.length === 0) setMessage("No patient found. Check the UHID or mobile number, or use New patient.");
        else setMatches(list);
      } catch (error) {
        setMessage(error?.message ?? "The search failed. Try again.");
      }
    });
  }

  function book() {
    setMessage(null);
    startTransition(async () => {
      try {
        await unwrapAction(bookAppointmentAction({ ...slotOf(pick, visitDate), patientId: chosen.id }));
        notifySaved({ entity: "appointment", name: `${chosen.fullName} · ${slotText(pick)}`, isEdit: false });
        onBooked();
      } catch (error) {
        const msg = error?.message ?? "Something went wrong. Try again.";
        setMessage(msg);
        notifyError("Couldn't book the appointment", msg);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={search} role="search" className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="UHID, mobile number or name" aria-label="Find the patient" className="pl-8" autoComplete="off" />
        </div>
        <Button type="submit" variant="outline" disabled={pending || !text.trim()}>Find</Button>
      </form>
      {matches.length > 0 && (
        <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto" aria-label="Matching patients">
          {matches.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setChosen(p)}
                aria-pressed={chosen?.id === p.id}
                className={`flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted ${chosen?.id === p.id ? "border-primary bg-muted" : ""}`}
              >
                <span className="truncate font-medium">{p.fullName}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.uhid} · {p.mobileNo}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
      <DialogFooter>
        <Button type="button" onClick={book} disabled={!chosen || pending || !online}>{pending ? "Booking..." : "Book appointment"}</Button>
      </DialogFooter>
    </div>
  );
}

// The booking window for one chosen token or time: it only holds it. A new person needs a name and mobile number; a returning patient is found
// by UHID, mobile number or name. Nothing is registered and no visit or fee is created here.
export function AppointmentDialog({ pick, visitDate, canFindPatients, onClose, onBooked }) {
  return (
    <Dialog open={Boolean(pick)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {pick && (
          <>
            <DialogHeader>
              <DialogTitle>Book {pick.session.mode === "TOKEN" ? `token ${pick.tokenNo}` : pick.slotStart}</DialogTitle>
              <DialogDescription>
                {pick.doctor.name} · {pick.session.name} · {dmy(visitDate)}
              </DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="new" key={`${pick.doctor.id}-${pick.session.sessionId}-${pick.tokenNo}-${pick.slotStart}`}>
              <TabsList className="w-full">
                <TabsTrigger value="new">New patient</TabsTrigger>
                {canFindPatients && <TabsTrigger value="existing">Existing patient</TabsTrigger>}
              </TabsList>
              <TabsContent value="new" className="pt-3">
                <NewPerson pick={pick} visitDate={visitDate} onBooked={onBooked} />
              </TabsContent>
              {canFindPatients && (
                <TabsContent value="existing" className="pt-3">
                  <ExistingPatient pick={pick} visitDate={visitDate} onBooked={onBooked} />
                </TabsContent>
              )}
            </Tabs>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
