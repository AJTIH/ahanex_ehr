"use client";

import { useRef, useState, useTransition } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { CheckCheck, Plus, Save, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { issuesToErrors } from "@/features/visit/components/consultation-payload";
import { NOT_AVAILABLE_TEXT, NotAvailableTab } from "./consultation-tabs";
import { PrescriptionTable } from "./prescription-table";
import { ProcedureRequests } from "./procedure-requests";
import { AdmissionRequest } from "./admission-request";
import { addAddendumAction, completeConsultationAction, saveConsultationDraftAction } from "../actions/consultation-actions";
import { paths } from "../constants/consultation-constants";
import { completeConsultationSchema, consultationSchema } from "../validations/consultation-validation";

const LABEL = "text-xs";
const blank = (v) => (v === null || v === undefined ? "" : String(v));

// The values of the form as text, from the saved consultation (or empty).
export function toFormValues(c) {
  return {
    chiefComplaint: blank(c?.chiefComplaint),
    clinicalNotes: blank(c?.clinicalNotes),
    advice: blank(c?.advice),
    followUpDate: blank(c?.followUpDate),
    bpSystolic: blank(c?.bpSystolic),
    bpDiastolic: blank(c?.bpDiastolic),
    pulse: blank(c?.pulse),
    temperatureC: blank(c?.temperatureC),
    spo2: blank(c?.spo2),
    weightKg: blank(c?.weightKg),
    heightCm: blank(c?.heightCm),
    diagnoses: (c?.diagnoses?.length ? c.diagnoses : [""]).map((text) => ({ text })),
    procedures: (c?.procedures ?? []).map((p) => ({ procedureId: String(p.procedureId), schedule: p.schedule, sessions: blank(p.sessions), instructions: blank(p.instructions) })),
    admission: c?.admission
      ? {
          admissionType: c.admission.admissionType,
          priority: c.admission.priority,
          departmentId: c.admission.departmentId == null ? "" : String(c.admission.departmentId),
          bedCategory: c.admission.bedCategory,
          provisionalDiagnosis: blank(c.admission.provisionalDiagnosis),
          reason: blank(c.admission.reason),
          expectedStayDays: blank(c.admission.expectedStayDays),
          insuranceType: c.admission.insuranceType,
          remarks: blank(c.admission.remarks),
        }
      : null,
    investigations: (c?.investigations ?? []).map((p) => ({ procedureId: String(p.procedureId), schedule: p.schedule, sessions: blank(p.sessions), instructions: blank(p.instructions) })),
    prescriptions: (c?.prescriptions ?? []).map((p) => ({
      itemId: p.itemId ? String(p.itemId) : "",
      medicineName: blank(p.medicineName),
      dose: blank(p.dose),
      frequency: blank(p.frequency),
      duration: blank(p.duration),
      quantity: blank(p.quantity),
      instructions: blank(p.instructions),
    })),
  };
}

// Which section a field lives in, so a save with an error can scroll to it.
const TAB_OF_FIELD = {
  bpSystolic: "notes", bpDiastolic: "notes", pulse: "notes", temperatureC: "notes", spo2: "notes", weightKg: "notes", heightCm: "notes",
  chiefComplaint: "notes", clinicalNotes: "notes", diagnoses: "diagnosis", prescriptions: "prescription", procedures: "procedures", investigations: "investigations", admission: "admission", advice: "followup", followUpDate: "followup",
};
const tabsWithErrors = (errors) => [...new Set(Object.keys(errors).map((k) => TAB_OF_FIELD[k]).filter(Boolean))];

const toPayload = (v) => ({ ...v, diagnoses: v.diagnoses.map((d) => d.text) });

// The doctor's working screen: vitals, complaint, diagnoses, notes, prescription, advice and follow-up. "Save draft" keeps it open;
// "Complete consultation" locks it (after a confirmation) and completes the visit. The server checks everything again.
//   consultation: { id, ... } the saved record    items: [{ id, code, name, unit }]    visit: { id, visitNo, visitDate }
export function ConsultationForm({ consultation, items, masters, procedureChoices, admissionDepartments = [], admissionRoomTypes = [], rights, visit, overview, history, assessment }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const mode = useRef("draft");
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  // How many prescription lines / procedure requests are stored: those need the Edit right to change, lines added since need only Add.
  const [saved, setSaved] = useState({ rx: consultation.prescriptions.length, proc: consultation.procedures.length, inv: consultation.investigations.length, adm: Boolean(consultation.admission) });

  const {
    register,
    control,
    setValue,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm({
    defaultValues: toFormValues(consultation),
    resolver: async (values) => {
      const schema = mode.current === "complete" ? completeConsultationSchema : consultationSchema;
      const result = schema.safeParse(toPayload(values));
      if (result.success) return { values, errors: {} };
      return { values: {}, errors: issuesToErrors(result.error.issues) };
    },
  });
  const diagnoses = useFieldArray({ control, name: "diagnoses" });
  const prescriptions = useFieldArray({ control, name: "prescriptions" });
  const procedures = useFieldArray({ control, name: "procedures" });
  const investigations = useFieldArray({ control, name: "investigations" });
  // A save that fails validation scrolls to the first section that holds an error.
  const showFirstError = (formErrors) => {
    const first = tabsWithErrors(formErrors)[0];
    if (first) document.getElementById(`sec-${first}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  function run(task, { toast } = {}) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await task();
        if (toast) toast();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the consultation", message);
      }
    });
  }

  const saveDraft = handleSubmit(
    (values) =>
      run(async () => {
        const result = await unwrapAction(saveConsultationDraftAction(consultation.id, toPayload(values)));
        setSavedAt(new Date(result.savedAt));
        setSaved({ rx: values.prescriptions.length, proc: values.procedures.length, inv: values.investigations.length, adm: Boolean(values.admission) });
      }),
    showFirstError,
  );

  function startComplete() {
    mode.current = "complete";
    handleSubmit(() => setConfirmOpen(true), showFirstError)();
  }

  function confirmComplete() {
    run(
      async () => {
        await unwrapAction(completeConsultationAction(consultation.id, toPayload(getValues())));
        setConfirmOpen(false);
        notifySaved({ entity: "consultation", name: visit.visitNo, isEdit: false });
        router.push(paths.queue);
      },
    );
  }

  const text = (name, label, props = {}) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
      <Input id={name} {...register(name)} autoComplete="off" aria-invalid={Boolean(errors[name])} {...props} />
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        mode.current = "draft";
        saveDraft();
      }}
      className="flex flex-col gap-3"
      noValidate
    >
      <SavingOverlay show={pending} />

      <div className="flex flex-col gap-3">
      <section id="sec-overview" className="scroll-mt-44">{overview}</section>
      <section id="sec-history" className="scroll-mt-44">{history}</section>
      <section id="sec-assessment" className="scroll-mt-44">{assessment}</section>

      <section id="sec-notes" className="scroll-mt-44 flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Vitals</CardTitle>
          <CardDescription>Leave a box empty when it was not measured.</CardDescription>
        </CardHeader>
        {/* One row once the card is wide enough (container query, so the side column does not matter); wraps to 4 / 2 columns when narrow. */}
        <CardContent className="@container">
          <div className="grid grid-cols-2 gap-x-3 gap-y-3 @md:grid-cols-4 @2xl:grid-cols-7">
            {text("bpSystolic", "BP sys", { inputMode: "numeric" })}
            {text("bpDiastolic", "BP dia", { inputMode: "numeric" })}
            {text("pulse", "Pulse (/min)", { inputMode: "numeric" })}
            {text("temperatureC", "Temp (°C)", { inputMode: "decimal" })}
            {text("spo2", "SpO₂ (%)", { inputMode: "numeric" })}
            {text("weightKg", "Weight (kg)", { inputMode: "decimal" })}
            {text("heightCm", "Height (cm)", { inputMode: "decimal" })}
          </div>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Complaint and examination</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Field className="gap-1" data-invalid={Boolean(errors.chiefComplaint)}>
            <FieldLabel htmlFor="chiefComplaint" className={`${LABEL} after:ml-0.5 after:text-destructive after:content-['*']`}>Chief complaint</FieldLabel>
            <Textarea id="chiefComplaint" rows={2} maxLength={1000} {...register("chiefComplaint")} aria-invalid={Boolean(errors.chiefComplaint)} />
            <FieldError className="text-xs" errors={[errors.chiefComplaint]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.clinicalNotes)}>
            <FieldLabel htmlFor="clinicalNotes" className={LABEL}>Clinical notes</FieldLabel>
            <Textarea id="clinicalNotes" rows={4} maxLength={4000} {...register("clinicalNotes")} aria-invalid={Boolean(errors.clinicalNotes)} />
            <FieldError className="text-xs" errors={[errors.clinicalNotes]} />
          </Field>
        </CardContent>
      </Card>
      </section>

      <section id="sec-diagnosis" className="scroll-mt-44">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Diagnosis</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className={`${LABEL} font-medium after:ml-0.5 after:text-destructive after:content-['*']`}>Diagnosis</span>
              <Button type="button" variant="outline" size="sm" onClick={() => diagnoses.append({ text: "" })} disabled={diagnoses.fields.length >= 10}>
                <Plus /> Add diagnosis
              </Button>
            </div>
            {diagnoses.fields.map((row, index) => {
              const rowError = errors.diagnoses?.[index];
              return (
                <div key={row.id} className="flex items-start gap-2">
                  <Field className="flex-1 gap-1" data-invalid={Boolean(rowError)}>
                    <Input aria-label={`Diagnosis ${index + 1}`} maxLength={250} autoComplete="off" {...register(`diagnoses.${index}.text`)} aria-invalid={Boolean(rowError)} />
                    <FieldError className="text-xs" errors={[rowError?.text ?? (rowError?.message ? rowError : undefined)]} />
                  </Field>
                  {diagnoses.fields.length > 1 && (
                    <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Remove diagnosis ${index + 1}`} onClick={() => diagnoses.remove(index)}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              );
            })}
            {errors.diagnoses?.message && (
              <p role="alert" className="text-xs text-destructive">
                {errors.diagnoses.message}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      </section>

      {rights.prescription.view && (
      <section id="sec-prescription" className="scroll-mt-44">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Prescription</CardTitle>
          <CardDescription>Add each medicine; use the pencil to change a line and the bin to remove it.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <PrescriptionTable fields={prescriptions.fields} append={prescriptions.append} update={prescriptions.update} remove={prescriptions.remove} errors={errors} items={items} masters={masters} can={rights.prescription} savedCount={saved.rx} />
        </CardContent>
      </Card>
      </section>
      )}

      {rights.investigation.view && (
        <section id="sec-investigations" className="scroll-mt-44">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Investigation requests</CardTitle>
              <CardDescription>Lab, radiology and other tests. Tick a favourite, or request any investigation with when it is to be done. They go to procedure billing as pending requests.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <ProcedureRequests kind="INVESTIGATION" fields={investigations.fields} append={investigations.append} update={investigations.update} remove={investigations.remove} errors={errors} choices={procedureChoices} can={rights.investigation} savedCount={saved.inv} />
            </CardContent>
          </Card>
        </section>
      )}

      {rights.procedure.view && (
        <section id="sec-procedures" className="scroll-mt-44">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Procedure requests</CardTitle>
              <CardDescription>Tick a favourite, or request any procedure with when it is to be done. They go to procedure billing as pending requests.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <ProcedureRequests kind="PROCEDURE" fields={procedures.fields} append={procedures.append} update={procedures.update} remove={procedures.remove} errors={errors} choices={procedureChoices} can={rights.procedure} savedCount={saved.proc} />
            </CardContent>
          </Card>
        </section>
      )}

      <section id="sec-referral" className="scroll-mt-44">
        <NotAvailableTab title={NOT_AVAILABLE_TEXT.referral[0]}>{NOT_AVAILABLE_TEXT.referral[1]}</NotAvailableTab>
      </section>

      {rights.admission.view && (
        <section id="sec-admission" className="scroll-mt-44">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>IP admission request</CardTitle>
              <CardDescription>Advise an admission from this consultation. It is saved with the consultation and sent to the IP admission desk when you complete it.</CardDescription>
            </CardHeader>
            <CardContent>
              <AdmissionRequest control={control} register={register} setValue={setValue} errors={errors} departments={admissionDepartments} roomTypes={admissionRoomTypes} can={rights.admission} saved={saved.adm} firstDiagnosis={(getValues("diagnoses") ?? []).map((d) => d.text).find((t) => t?.trim()) ?? ""} />
            </CardContent>
          </Card>
        </section>
      )}

      <section id="sec-followup" className="scroll-mt-44">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Advice and follow-up</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Field className="gap-1" data-invalid={Boolean(errors.advice)}>
            <FieldLabel htmlFor="advice" className={LABEL}>Advice and instructions to the patient</FieldLabel>
            <Textarea id="advice" rows={3} maxLength={1000} {...register("advice")} aria-invalid={Boolean(errors.advice)} />
            <FieldError className="text-xs" errors={[errors.advice]} />
          </Field>
          <Field className="gap-1 self-start" data-invalid={Boolean(errors.followUpDate)}>
            <FieldLabel htmlFor="followUpDate" className={LABEL}>Follow-up date</FieldLabel>
            <Input id="followUpDate" type="date" min={visit.visitDate} {...register("followUpDate")} aria-invalid={Boolean(errors.followUpDate)} />
            <FieldDescription className="text-xs">Optional.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.followUpDate]} />
          </Field>
        </CardContent>
      </Card>

      </section>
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
      {/* Always in reach: a long form should not need a scroll back down to save. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-col-reverse gap-2 rounded-lg border bg-background/95 p-3 shadow-sm backdrop-blur sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        <Button type="button" onClick={startComplete} disabled={pending || !online}>
          <CheckCheck /> Complete consultation
        </Button>
        <Button type="submit" variant="outline" disabled={pending || !online}>
          <Save /> Save draft
        </Button>
        <span role="status" className="text-sm text-muted-foreground sm:ml-auto">
          {savedAt ? `Draft saved at ${savedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : "Not saved yet"}
        </span>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !pending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Complete this consultation?</AlertDialogTitle>
            <AlertDialogDescription>
              The record is locked and the visit is marked completed. You can still add dated addenda afterwards, but the findings, diagnosis and prescription cannot be edited.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>Keep editing</AlertDialogCancel>
            <Button type="button" disabled={pending || !online} onClick={confirmComplete}>
              {pending ? "Completing..." : "Complete and lock"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

// The addendum box under a completed consultation (OPD.ADDENDUM.ADD). Append-only: it adds a dated note; nothing above changes.
export function AddendumForm({ consultationId, visitId }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (note.trim().length < 3) return setError("Write the addendum.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(addAddendumAction(consultationId, visitId, { note: note.trim() }));
        setNote("");
        notifySaved({ entity: "addendum", isEdit: false });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't add the addendum", message);
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Field className="gap-1">
        <FieldLabel htmlFor="addendum" className={LABEL}>Add an addendum</FieldLabel>
        <Textarea id="addendum" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        <FieldDescription className="text-xs">A dated note added after completion, for example a result that came back later. It cannot be edited or removed.</FieldDescription>
      </Field>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" size="sm" disabled={pending || !online}>
          {pending ? "Saving..." : "Add addendum"}
        </Button>
      </div>
    </form>
  );
}
