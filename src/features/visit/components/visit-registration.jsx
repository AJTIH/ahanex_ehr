"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { ArrowLeft, Search, UserRound, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { VisitReceiptDialog } from "./visit-receipt-dialog";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { appointmentsForPatientAction, bookVisitAction, findPatientsForVisitAction } from "../actions/visit-actions";
import { CheckInBanner, appointmentWhen, dmy } from "./check-in-dialog";
import { useDesk } from "./desk-panel";
import { ConsultationFields, PaymentSection } from "./consultation-fields";
import { consultationFromAppointment, emptyConsultation, newVisitResolver, toConsultationPayload } from "./consultation-payload";
import { DoctorInfoCard } from "./doctor-info-card";
import { useConsultationData } from "./use-consultation-data";

const toPaise = (amount) => Math.round(Number(amount) * 100);

// The visit registration desk page: type the UHID (or a mobile number / name), the patient loads, then the doctor, session, fee and
// token are chosen and the visit is booked. When the bill is above zero a payment dialog opens on Save.
//   options: { doctors, today, lastDate, canTakePayments }
//   checkIn / checkInPatient: a held appointment being checked in (opened from the Appointment button) and its patient: the form starts with both.
export function VisitRegistration({ options, checkIn = null, checkInPatient = null }) {
  const [patient, setPatient] = useState(checkInPatient);
  const [appointment, setAppointment] = useState(checkIn); // the held appointment this visit checks in, or null for a normal booking
  const [prompt, setPrompt] = useState(null); // { patient, items }: the patient entered already has an appointment
  const [formKey, setFormKey] = useState(0); // a new key gives the next patient a clean form
  const [receipt, setReceipt] = useState(null); // the saved visit whose receipt PDF is shown
  const desk = useDesk();

  // A patient chosen by UHID (or mobile or name): when they already have a held appointment, ask whether to continue with it.
  async function selectPatient(p) {
    setPatient(p);
    setAppointment(null);
    try {
      const items = await unwrapAction(appointmentsForPatientAction(p.id));
      if (items.length > 0) setPrompt({ patient: p, items });
    } catch {
      // The prompt is a help; booking a normal visit still works.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PatientLookup
        selected={patient}
        onSelect={selectPatient}
        onClear={() => {
          setPatient(null);
          setAppointment(null);
        }}
        today={options.today}
      />
      <AppointmentPrompt
        prompt={prompt}
        onYes={(chosen) => {
          setAppointment(chosen);
          setPrompt(null);
        }}
        onNo={() => setPrompt(null)}
      />
      {patient && (
        <VisitBooking
          key={`${patient.id}-${appointment?.id ?? "none"}-${formKey}`}
          patient={patient}
          options={options}
          appointment={appointment}
          onDetach={() => setAppointment(null)}
          onBooked={(result) => {
            setPatient(null);
            setAppointment(null);
            setFormKey((k) => k + 1);
            setReceipt({ visitId: result.visitId, visitNo: result.visitNo });
          }}
        />
      )}
      <VisitReceiptDialog
        visitId={receipt?.visitId ?? null}
        visitNo={receipt?.visitNo}
        onClose={() => {
          setReceipt(null);
          desk?.close(); // back to today's list, which now shows the new visit
        }}
      />
    </div>
  );
}

// The "already has an appointment" question: asked when the UHID entered belongs to a patient with a held appointment.
function AppointmentPrompt({ prompt, onYes, onNo }) {
  const first = prompt?.items[0];
  return (
    <Dialog open={Boolean(prompt)} onOpenChange={(open) => !open && onNo()}>
      <DialogContent className="sm:max-w-md">
        {prompt && first && (
          <>
            <DialogHeader>
              <DialogTitle>Appointment found</DialogTitle>
              <DialogDescription>
                {prompt.patient.fullName} already has an appointment for {first.doctorName} ({first.sessionName}, {appointmentWhen(first)}) on {dmy(first.visitDate)}
                {prompt.items.length > 1 ? ` and ${prompt.items.length - 1} more` : ""}. Do you want to continue?
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">Yes checks the patient in with that token or time. No books a new visit as usual and leaves the appointment waiting.</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onNo}>No, book a new visit</Button>
              <Button type="button" onClick={() => onYes(first)}>Yes, continue with the appointment</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PatientLookup({ selected, onSelect, onClear, today }) {
  const [text, setText] = useState("");
  const [matches, setMatches] = useState([]);
  const [message, setMessage] = useState(null);
  const [pending, startTransition] = useTransition();
  const desk = useDesk();
  const router = useRouter();

  // Back to today's list: closes the desk panel, or goes to the previous page when the form is a page of its own.
  function goBack() {
    if (desk) desk.close();
    else router.back();
  }

  function choose(p) {
    setMatches([]);
    setMessage(null);
    setText("");
    onSelect(p);
  }

  function search(event) {
    event.preventDefault();
    const q = text.trim();
    if (!q) return;
    setMessage(null);
    setMatches([]);
    startTransition(async () => {
      try {
        const list = await unwrapAction(findPatientsForVisitAction(q));
        if (list.length === 0) setMessage("No patient found. Check the UHID, or register the patient first.");
        else if (list.length === 1 && list[0].uhid.toLowerCase() === q.toLowerCase()) choose(list[0]); // an exact UHID loads at once
        else setMatches(list);
      } catch (error) {
        setMessage(error?.message ?? "The search failed. Try again.");
      }
    });
  }

  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3">
        <form onSubmit={search} className="flex flex-col gap-2 sm:flex-row" role="search">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Enter UHID, mobile number or name, then press Enter"
              aria-label="Find the patient"
              className="pl-8"
              autoFocus
              autoComplete="off"
            />
          </div>
          <Button type="submit" disabled={pending || !text.trim()}>
            {pending ? "Searching..." : "Find patient"}
          </Button>
          <Button type="button" variant="outline" onClick={goBack}>
            <ArrowLeft />
            Back
          </Button>
        </form>

        {message && (
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        )}

        {matches.length > 0 && (
          <ul className="flex flex-col divide-y rounded-md border" aria-label="Matching patients">
            {matches.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => choose(p)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm hover:bg-muted">
                  <span className="font-mono">{p.uhid}</span>
                  <span className="font-medium">{p.fullName}</span>
                  <span className="text-muted-foreground">{p.mobileNo}</span>
                  {!p.isActive && <Badge variant="outline">Inactive</Badge>}
                </button>
              </li>
            ))}
          </ul>
        )}

        {selected && <PatientInfo patient={selected} today={today} onClear={onClear} />}
      </CardContent>
    </Card>
  );
}

function PatientInfo({ patient, today, onClear }) {
  const items = [
    ["UHID", patient.uhid],
    ["Age / gender", ageSexText(patient, today)],
    ["Mobile", patient.mobileNo],
    ["Category", patient.categoryName ?? "Not set"],
  ];
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-md border bg-muted/40 p-3">
      <UserRound className="mt-0.5 size-5 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <p className="font-medium">{patient.fullName}</p>
          {!patient.isActive && <Badge variant="outline">Inactive</Badge>}
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {items.map(([label, value]) => (
            <div key={label} className="flex gap-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={label === "UHID" ? "font-mono" : ""}>{value}</dd>
            </div>
          ))}
        </dl>
        {!patient.isActive && <p className="text-sm text-destructive">This patient is inactive. Reactivate the patient before booking a visit.</p>}
      </div>
      <Button type="button" variant="ghost" size="icon" aria-label="Choose another patient" onClick={onClear}>
        <X />
      </Button>
    </div>
  );
}

function VisitBooking({ patient, options, appointment, onDetach, onBooked }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [payOpen, setPayOpen] = useState(false);
  const {
    handleSubmit,
    control,
    setValue,
    setError,
    formState: { errors },
  } = useForm({ resolver: newVisitResolver(patient.id), defaultValues: { consultation: appointment ? consultationFromAppointment(appointment, options.today) : emptyConsultation(options.today) } });

  const values = useWatch({ control });
  const consultation = values.consultation ?? emptyConsultation(options.today);
  const consult = useConsultationData({ doctorId: consultation.doctorId, visitDate: consultation.visitDate, patientId: patient.id });
  const quoteTotal = consult.quote?.totalAmount ?? null;
  const needsPayment = Boolean(options.canTakePayments && quoteTotal && toPaise(quoteTotal) > 0);

  function save(data) {
    startTransition(async () => {
      try {
        const result = await unwrapAction(bookVisitAction({ ...toConsultationPayload(data.consultation), patientId: patient.id }));
        notifySaved({ entity: "visit", name: `${result.visitNo} · ${result.tokenNo ? `token ${result.tokenNo}` : result.slotStart}`, isEdit: false });
        setPayOpen(false);
        onBooked(result); // the receipt modal opens in the parent; the desk closes when it is closed
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't book the visit", message);
      }
    });
  }

  function onSubmit(data) {
    setSubmitError(null);
    const session = consult.availability?.sessions.find((s) => String(s.sessionId) === String(consultation.sessionId));
    if (session?.mode === "SLOT" && !consultation.slotStart) {
      setError("consultation.slotStart", { type: "validation", message: "Choose a time." });
      return;
    }
    if (needsPayment) {
      setPayOpen(true); // the payment is asked for in a dialog before anything is saved
      return;
    }
    save(data);
  }

  const confirmPayment = handleSubmit((data) => save(data));

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      {appointment && <CheckInBanner appointment={appointment} onDetach={onDetach} />}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <ConsultationFields control={control} errors={errors} setValue={setValue} values={consultation} options={options} data={consult} paymentInDialog />
        <aside className="lg:sticky lg:top-4">
          <DoctorInfoCard doctors={options.doctors} doctorId={consultation.doctorId} data={consult} />
        </aside>
      </div>

      {submitError && !payOpen && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex">
        <Button type="submit" disabled={pending || !online || !patient.isActive} className="max-sm:w-full">
          {pending ? "Booking..." : needsPayment ? "Save and take payment" : "Save visit"}
        </Button>
      </div>

      <Dialog open={payOpen} onOpenChange={(open) => !pending && setPayOpen(open)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Payment</DialogTitle>
            <DialogDescription>
              {patient.fullName} · {patient.uhid}
              {quoteTotal ? ` · bill ${formatRupees(quoteTotal)}` : ""}. Enter what was received; anything not paid now stays on the bill.
            </DialogDescription>
          </DialogHeader>
          <PaymentSection
            control={control}
            errors={errors}
            setValue={setValue}
            values={consultation}
            total={quoteTotal}
            required
            emptyHint="Nothing received yet. The bill stays unpaid and can be paid later."
          />
          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setPayOpen(false)}>
              Back
            </Button>
            <Button type="button" disabled={pending || !online} onClick={confirmPayment}>
              {pending ? "Saving..." : "Save visit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
