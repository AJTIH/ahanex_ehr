"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { VisitReceiptDialog } from "./visit-receipt-dialog";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { bookVisitAction } from "../actions/visit-actions";
import { ConsultationFields } from "./consultation-fields";
import { emptyConsultation, newVisitResolver, toConsultationPayload } from "./consultation-payload";
import { DoctorInfoCard } from "./doctor-info-card";
import { useConsultationData } from "./use-consultation-data";

// A visit for a patient who is already registered (a revisit). Same Consultation card and doctor card as the registration form; the
// patient's category and earlier visits decide the fee (revisit fee, or none inside the free window), and no registration fee is charged.
//   patient: { id, uhid, fullName }      options: { doctors, today, lastDate, canTakePayments }
export function NewVisitForm({ patient, options }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const {
    handleSubmit,
    control,
    setValue,
    setError,
    formState: { errors },
  } = useForm({ resolver: newVisitResolver(patient.id), defaultValues: { consultation: emptyConsultation(options.today) } });

  const values = useWatch({ control });
  const consultation = values.consultation ?? emptyConsultation(options.today);
  const consult = useConsultationData({ doctorId: consultation.doctorId, visitDate: consultation.visitDate, patientId: patient.id });

  function onSubmit(data) {
    setSubmitError(null);
    const session = consult.availability?.sessions.find((s) => String(s.sessionId) === String(consultation.sessionId));
    if (session?.mode === "SLOT" && !consultation.slotStart) {
      setError("consultation.slotStart", { type: "validation", message: "Choose a time." });
      return;
    }
    startTransition(async () => {
      try {
        const result = await unwrapAction(bookVisitAction({ ...toConsultationPayload(data.consultation), patientId: patient.id }));
        notifySaved({ entity: "visit", name: `${result.visitNo} · ${result.tokenNo ? `token ${result.tokenNo}` : result.slotStart}`, isEdit: false });
        setReceipt({ visitId: result.visitId, visitNo: result.visitNo }); // closing the modal goes to the patient's visits
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't book the visit", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <ConsultationFields control={control} errors={errors} setValue={setValue} values={consultation} options={options} data={consult} />
        <aside className="lg:sticky lg:top-4">
          <DoctorInfoCard doctors={options.doctors} doctorId={consultation.doctorId} data={consult} />
        </aside>
      </div>

      {submitError && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        <Button type="submit" disabled={pending || !online}>
          {pending ? "Booking..." : "Book visit"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
      <VisitReceiptDialog visitId={receipt?.visitId ?? null} visitNo={receipt?.visitNo} onClose={() => router.push(`/clinic/patients/${patient.id}?tab=visits`)} />
    </form>
  );
}
