"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { BedDouble } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { PatientLookup } from "@/features/billing/components/patient-lookup";
import { admitAction, findPatientsForAdmissionAction, updateAdmissionAction } from "../actions/ip-admission-actions";
import { ADMISSION_SOURCES, ADMISSION_TYPES, INSURANCE_TYPES, paths } from "../constants/ip-admission-constants";
import { createAdmissionSchema, updateAdmissionSchema } from "../validations/ip-admission-validation";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const NONE = "none";
const nowTime = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function Pick({ control, name, label, options, errors, required = true, none, disabled }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(errors[name])}>
          <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
          <Select value={field.value === "" || field.value == null ? (none ? NONE : "") : String(field.value)} onValueChange={(v) => field.onChange(v === NONE ? "" : v)} disabled={disabled}>
            <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(errors[name])}>
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {none && <SelectItem value={NONE}>{none}</SelectItem>}
              {options.map((o) => (
                <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError className="text-xs" errors={[errors[name]]} />
        </Field>
      )}
    />
  );
}

// The admission form. New: find the patient (or arrive from a doctor's request, which pre-fills it) and fill the admission; the server issues the IP number.
// Edit: only what can change after admission. `options`: ipAdmissionService.formOptions(); `admission`: the stored admission when editing.
export function AdmissionForm({ options, admission = null }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(admission);
  const request = options?.request ?? null;
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [patient, setPatient] = useState(request ? { id: request.patientId, uhid: request.uhid, fullName: request.patientName, mobileNo: request.mobileNo ?? "" } : null);

  const doctorOptions = (options?.doctors ?? []).map((d) => ({ value: String(d.id), label: d.speciality ? `${d.name} · ${d.speciality}` : d.name }));
  const today = options?.today;
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateAdmissionSchema : createAdmissionSchema),
    defaultValues: isEdit
      ? {
          consultantDoctorId: String(admission.consultantDoctorId),
          referringDoctorName: admission.referringDoctorName ?? "",
          provisionalDiagnosis: admission.provisionalDiagnosis,
          admissionReason: admission.admissionReason,
          attenderName: admission.attenderName,
          attenderRelationshipId: admission.attenderRelationshipId == null ? "" : String(admission.attenderRelationshipId),
          attenderMobile: admission.attenderMobile,
          attenderAddress: admission.attenderAddress ?? "",
          insuranceType: admission.insuranceType,
          expectedDischargeDate: admission.expectedDischargeDate ?? "",
        }
      : {
          requestId: request ? String(request.id) : "",
          bedId: "",
          admittedDate: today,
          admittedTime: nowTime(),
          admissionType: request ? request.admissionType : "ELECTIVE",
          admissionSource: request ? "OP" : "DIRECT",
          departmentId: request?.departmentId ? String(request.departmentId) : "",
          admittingDoctorId: request ? String(request.doctorId) : "",
          consultantDoctorId: request ? String(request.doctorId) : "",
          referringDoctorName: "",
          provisionalDiagnosis: request?.provisionalDiagnosis ?? "",
          admissionReason: request?.reason ?? "",
          attenderName: "",
          attenderRelationshipId: "",
          attenderMobile: "",
          attenderAddress: "",
          insuranceType: request ? request.insuranceType : "CASH",
          expectedDischargeDate: request?.expectedStayDays ? addDays(today, request.expectedStayDays) : "",
        },
  });

  function onSubmit(data) {
    setSubmitError(null);
    if (!isEdit && !patient) {
      setSubmitError("Find the patient first.");
      return;
    }
    startTransition(async () => {
      try {
        const payload = {
          ...data,
          bedId: data.bedId ?? "",
          expectedDischargeDate: data.expectedDischargeDate ?? "",
          referringDoctorName: data.referringDoctorName ?? "",
          attenderAddress: data.attenderAddress ?? "",
          attenderRelationshipId: data.attenderRelationshipId ?? "",
        };
        if (isEdit) {
          await unwrapAction(updateAdmissionAction(admission.id, payload));
          notifySaved({ entity: "admission", name: admission.ipNo, isEdit: true });
          router.push(paths.admission(admission.id));
        } else {
          const result = await unwrapAction(admitAction({ ...payload, patientId: patient.id, requestId: data.requestId ?? "" }));
          notifySaved({ entity: "admission", name: result.ipNo, isEdit: false });
          router.push(paths.admission(result.id));
        }
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the admission", message);
        if (/consultant/i.test(message)) setError("consultantDoctorId", { type: "server", message });
      }
    });
  }

  const departments = (options?.departments ?? []).map((d) => ({ value: d.id, label: d.name }));
  const relationships = (options?.relationships ?? []).map((r) => ({ value: r.id, label: r.name }));
  const field = (name, label, props = {}, required = false) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
      <Input id={name} {...register(name)} autoComplete="off" aria-invalid={Boolean(errors[name])} {...props} />
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3" noValidate>
      <SavingOverlay show={pending} />

      <Card size="sm">
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-10">
              <AvatarFallback className="bg-primary/10 text-primary">
                <BedDouble className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle>{isEdit ? admission.ipNo : "New admission"}</CardTitle>
              <CardDescription>{isEdit ? `${admission.patient.fullName} · ${admission.patient.uhid}` : "The IP number is issued when the admission is saved."}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {!isEdit && (
            <>
              <PatientLookup selected={patient} onSelect={setPatient} onClear={() => !request && setPatient(null)} searchAction={findPatientsForAdmissionAction} nested noneHint="Register the patient first." />
              {request && (
                <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                  From the consultation of {request.visitNo} ({request.doctorName}): {request.priority === "URGENT" ? "urgent, " : ""}
                  {request.remarks ? `remarks: ${request.remarks}` : "no remarks"}.
                </p>
              )}
            </>
          )}
          {!isEdit && (
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
              {field("admittedDate", "Admission date", { type: "date", max: today }, true)}
              {field("admittedTime", "Admission time", { type: "time" }, true)}
              <Pick control={control} name="admissionType" label="Type of admission" options={ADMISSION_TYPES} errors={errors} />
              <Pick control={control} name="admissionSource" label="Admission source" options={ADMISSION_SOURCES} errors={errors} />
            </div>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Doctors and department</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {!isEdit && <Pick control={control} name="departmentId" label="Admitting department" options={departments} errors={errors} />}
          {!isEdit && (
            <Controller
              control={control}
              name="admittingDoctorId"
              render={({ field: f }) => (
                <Field className="gap-1" data-invalid={Boolean(errors.admittingDoctorId)}>
                  <FieldLabel htmlFor="admittingDoctorId" className={`text-xs ${REQUIRED}`}>Admitting doctor</FieldLabel>
                  <SearchableSelect id="admittingDoctorId" value={f.value} onValueChange={f.onChange} options={doctorOptions} placeholder="Search the doctors" />
                  <FieldError className="text-xs" errors={[errors.admittingDoctorId]} />
                </Field>
              )}
            />
          )}
          <Controller
            control={control}
            name="consultantDoctorId"
            render={({ field: f }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.consultantDoctorId)}>
                <FieldLabel htmlFor="consultantDoctorId" className={`text-xs ${REQUIRED}`}>Consultant doctor</FieldLabel>
                <SearchableSelect id="consultantDoctorId" value={f.value} onValueChange={f.onChange} options={doctorOptions} placeholder="Search the doctors" />
                <FieldDescription className="text-xs">The primary treating consultant.</FieldDescription>
                <FieldError className="text-xs" errors={[errors.consultantDoctorId]} />
              </Field>
            )}
          />
          {field("referringDoctorName", "Referring doctor", { maxLength: 150, placeholder: "If referred (optional)" })}
          {!isEdit && (options?.beds ?? []).length > 0 && (
            <Controller
              control={control}
              name="bedId"
              render={({ field: f }) => (
                <Field className="gap-1 sm:col-span-2 lg:col-span-3" data-invalid={Boolean(errors.bedId)}>
                  <FieldLabel htmlFor="bedId" className="text-xs">Bed (optional)</FieldLabel>
                  <SearchableSelect id="bedId" value={f.value ? String(f.value) : NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)} noneLabel="Allocate a bed later" options={options.beds.map((b) => ({ value: String(b.id), label: b.label }))} placeholder="Search the available beds" />
                  <FieldDescription className="text-xs">Only available beds are listed. You can also allocate a bed later from the admission or the bed board.</FieldDescription>
                  <FieldError className="text-xs" errors={[errors.bedId]} />
                </Field>
              )}
            />
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Diagnosis and reason</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
          {field("provisionalDiagnosis", "Provisional diagnosis", { maxLength: 250 }, true)}
          {field("expectedDischargeDate", "Expected discharge", { type: "date" })}
          <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.admissionReason)}>
            <FieldLabel htmlFor="admissionReason" className={`text-xs ${REQUIRED}`}>Reason for hospitalization</FieldLabel>
            <Textarea id="admissionReason" rows={3} maxLength={500} {...register("admissionReason")} aria-invalid={Boolean(errors.admissionReason)} />
            <FieldError className="text-xs" errors={[errors.admissionReason]} />
          </Field>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Attender and payment</CardTitle>
          <CardDescription>The primary contact person for this admission.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {field("attenderName", "Attender name", { maxLength: 120 }, true)}
          <Pick control={control} name="attenderRelationshipId" label="Relationship" options={relationships} errors={errors} required={false} none="Not stated" />
          {field("attenderMobile", "Attender mobile", { inputMode: "numeric", maxLength: 15 }, true)}
          <div className="sm:col-span-2">{field("attenderAddress", "Attender address", { maxLength: 250 })}</div>
          <Pick control={control} name="insuranceType" label="Payment" options={INSURANCE_TYPES} errors={errors} />
        </CardContent>
      </Card>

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
          {pending ? "Saving..." : isEdit ? "Save changes" : "Admit patient"}
        </Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
