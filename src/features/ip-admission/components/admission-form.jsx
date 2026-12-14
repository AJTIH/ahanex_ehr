"use client";

import { useEffect, useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { BedPickerDialog } from "./bed-picker-dialog";
import { PatientLookup } from "@/features/billing/components/patient-lookup";
import { admitAction, findPatientsForAdmissionAction, patientDetailsForAdmissionAction, patientRequestsForAdmissionAction, updateAdmissionAction } from "../actions/ip-admission-actions";
import { ADMISSION_REASONS, ADMISSION_SOURCES, ADMISSION_TYPES, INSURANCE_TYPES, paths } from "../constants/ip-admission-constants";
import { createAdmissionSchema, updateAdmissionSchema } from "../validations/ip-admission-validation";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const NONE = "none";
const nowTime = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());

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

  // The chosen patient's mobile, gender, age and address, read from the server whenever a patient is chosen.
  const [details, setDetails] = useState(null);
  const [bedOpen, setBedOpen] = useState(false);
  // A patient found by hand may already have a doctor's admission request waiting: the desk is offered to load it into the form.
  const [loadedRequest, setLoadedRequest] = useState(null);
  const [waitingRequests, setWaitingRequests] = useState([]);
  const patientId = patient?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    if (patientId) {
      unwrapAction(patientDetailsForAdmissionAction(patientId))
        .then((d) => !cancelled && setDetails({ patientId, ...d }))
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  // The referring doctor is kept as a name; an older admission may hold a name that is not in the doctor list, so keep it selectable.
  const currentReferring = isEdit ? admission.referringDoctorName : null;
  const referringOptions = [...new Set([...(currentReferring ? [currentReferring] : []), ...(options?.doctors ?? []).map((d) => d.name)])].map((n) => ({ value: n, label: n }));
  const today = options?.today;
  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    formState: { errors, isSubmitted },
  } = useForm({
    resolver: zodResolver(isEdit ? updateAdmissionSchema : createAdmissionSchema),
    defaultValues: isEdit
      ? {
          consultantDoctorId: String(admission.consultantDoctorId),
          referringDoctorName: admission.referringDoctorName ?? "",
          provisionalDiagnosis: admission.provisionalDiagnosis,
          admissionReason: admission.admissionReason,
          bystanderName: admission.bystanderName,
          bystanderRelationshipId: admission.bystanderRelationshipId == null ? "" : String(admission.bystanderRelationshipId),
          bystanderMobile: admission.bystanderMobile,
          bystanderAddress: admission.bystanderAddress ?? "",
          insuranceType: admission.insuranceType,
          expectedDischargeDate: admission.expectedDischargeDate ?? "",
        }
      : {
          patientId: request ? String(request.patientId) : "", // the patient is chosen above the form but is part of what is validated
          requestId: request ? String(request.id) : "",
          bedId: "",
          admittedDate: today,
          admittedTime: nowTime(),
          admissionType: request ? request.admissionType : "ELECTIVE",
          admissionSource: request ? "OP" : "DIRECT",
          departmentId: request?.departmentId && (options?.departments ?? []).some((d) => d.id === request.departmentId) ? String(request.departmentId) : "",
          admittingDoctorId: request ? String(request.doctorId) : "",
          referringDoctorName: "",
          admissionReason: request?.reason ?? "",
          bystanderName: "",
          bystanderRelationshipId: "",
          bystanderMobile: "",
          bystanderAddress: "",
          insuranceType: request ? request.insuranceType : "CASH",
        },
  });

  const activeRequest = loadedRequest ?? request;

  async function choosePatient(chosen) {
    setPatient(chosen);
    setValue("patientId", String(chosen.id), { shouldValidate: true });
    if (request || isEdit) return;
    try {
      setWaitingRequests(await unwrapAction(patientRequestsForAdmissionAction(chosen.id)));
    } catch {
      setWaitingRequests([]); // without the request-view right, or on a failed read, the desk just continues by hand
    }
  }
  function clearPatient() {
    if (request) return;
    setPatient(null);
    setValue("patientId", "");
    setDetails(null);
    setWaitingRequests([]);
    setLoadedRequest(null);
    setValue("requestId", "");
  }
  // Fills the form from the chosen request (what the doctor asked for); the desk still chooses the bed and the bystander.
  function loadRequest(r) {
    const known = (options?.departments ?? []).some((d) => d.id === r.departmentId);
    setValue("requestId", String(r.id));
    setValue("admissionType", r.admissionType);
    setValue("admissionSource", "OP");
    setValue("departmentId", known ? String(r.departmentId) : "");
    setValue("admittingDoctorId", String(r.doctorId));
    setValue("admissionReason", r.reason ?? "");
    setValue("insuranceType", r.insuranceType);
    setLoadedRequest(r);
    setWaitingRequests([]);
  }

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
          referringDoctorName: data.referringDoctorName ?? "",
          bystanderAddress: data.bystanderAddress ?? "",
          bystanderRelationshipId: data.bystanderRelationshipId ?? "",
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
      }
    });
  }

  // An older admission may hold free text; keep it selectable so editing does not lose it.
  const currentReason = isEdit ? admission.admissionReason : activeRequest?.reason;
  const reasonOptions = currentReason && !ADMISSION_REASONS.some((r) => r.value === currentReason) ? [{ value: currentReason, label: currentReason }, ...ADMISSION_REASONS] : ADMISSION_REASONS;
  // The admitting department box lists the specialities (each belongs to a department, which is what the admission stores);
  // the admitting doctor list follows the chosen speciality.
  const specialityList = (options?.departments ?? []).flatMap((d) => d.specialities.map((s) => ({ id: s.id, name: s.name, departmentId: d.id })));
  const watchedDepartment = useWatch({ control, name: "departmentId" });
  const [pickedSpeciality, setPickedSpeciality] = useState(null);
  const inDepartment = specialityList.filter((s) => String(s.departmentId) === String(watchedDepartment));
  const selectedSpeciality = specialityList.find((s) => s.id === pickedSpeciality && String(s.departmentId) === String(watchedDepartment)) ?? (inDepartment.length === 1 ? inDepartment[0] : null);
  const admittingDoctorOptions = selectedSpeciality
    ? (options?.doctors ?? []).filter((d) => d.specialityId === selectedSpeciality.id).map((d) => ({ value: String(d.id), label: d.name }))
    : [];
  const relationships = (options?.relationships ?? []).map((r) => ({ value: r.id, label: r.name }));
  const field = (name, label, props = {}, required = false) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
      <Input id={name} {...register(name)} autoComplete="off" aria-invalid={Boolean(errors[name])} {...props} />
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit, (invalid) => setSubmitError(Object.values(invalid).map((e) => e?.message).find(Boolean) ?? "Some details are missing or wrong. Check the fields marked in red."))} className="flex flex-col gap-3" noValidate>
      <SavingOverlay show={pending} />

      {/* Wide screens: doctors and department on the right. Narrow screens: the cards stack in filling order. */}
      <div className="grid gap-3 xl:grid-cols-3 xl:grid-rows-[auto_1fr] xl:items-start">
        <Card size="sm" className="xl:col-span-2">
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
                <PatientLookup selected={patient} onSelect={choosePatient} onClear={clearPatient} searchAction={findPatientsForAdmissionAction} nested noneHint="Register the patient first." />
                {patient && details?.patientId === patient.id && (
                  <dl className="grid gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      ["Mobile", [details.mobileNo, details.altMobileNo].filter(Boolean).join(" / ")],
                      ["Gender", details.gender],
                      ["Date of birth", details.dateOfBirth],
                      ["Category", details.categoryName],
                    ].map(([k, v]) => (
                      <div key={k} className="flex flex-col">
                        <dt className="text-xs text-muted-foreground">{k}</dt>
                        <dd>{v || "—"}</dd>
                      </div>
                    ))}
                    <div className="flex flex-col sm:col-span-2 lg:col-span-4">
                      <dt className="text-xs text-muted-foreground">Address</dt>
                      <dd>{details.address || "—"}</dd>
                    </div>
                  </dl>
                )}
                {activeRequest && (
                  <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                    From the consultation of {activeRequest.visitNo} ({activeRequest.doctorName}): {activeRequest.priority === "URGENT" ? "urgent, " : ""}
                    {activeRequest.remarks ? `remarks: ${activeRequest.remarks}` : "no remarks"}.
                  </p>
                )}
              </>
            )}
            {!isEdit && (
              <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                {/* One box for date and time; the form still holds them as admittedDate and admittedTime. */}
                <Field className="gap-1" data-invalid={Boolean(errors.admittedDate || errors.admittedTime)}>
                  <FieldLabel htmlFor="admittedAt" className={`text-xs ${REQUIRED}`}>Admission date and time</FieldLabel>
                  <Input
                    id="admittedAt"
                    type="datetime-local"
                    max={`${today}T23:59`}
                    defaultValue={`${getValues("admittedDate")}T${getValues("admittedTime")}`}
                    onChange={(e) => {
                      const [date = "", time = ""] = e.target.value.split("T");
                      setValue("admittedDate", date, { shouldValidate: isSubmitted });
                      setValue("admittedTime", time.slice(0, 5), { shouldValidate: isSubmitted });
                    }}
                    aria-invalid={Boolean(errors.admittedDate || errors.admittedTime)}
                  />
                  <FieldError className="text-xs" errors={[errors.admittedDate ?? errors.admittedTime]} />
                </Field>
                <Pick control={control} name="admissionType" label="Type of admission" options={ADMISSION_TYPES} errors={errors} />
                <Pick control={control} name="admissionSource" label="Admission source" options={ADMISSION_SOURCES} errors={errors} />
                <Pick control={control} name="insuranceType" label="Payment mode" options={INSURANCE_TYPES} errors={errors} />
                <Pick control={control} name="admissionReason" label="Reason for admission" options={reasonOptions} errors={errors} />
              </div>
            )}
          </CardContent>
        </Card>

        <Card size="sm" className="xl:col-start-3 xl:row-span-2 xl:row-start-1">
          <CardHeader className="border-b">
            <CardTitle>Doctors and department</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-x-3 gap-y-3 sm:grid-cols-2 xl:grid-cols-1">
            {!isEdit && (
              <Controller
                control={control}
                name="departmentId"
                render={({ field: f }) => (
                  <Field className="gap-1" data-invalid={Boolean(errors.departmentId)}>
                    <FieldLabel htmlFor="departmentId" className={`text-xs ${REQUIRED}`}>Admitting department</FieldLabel>
                    <SearchableSelect
                      id="departmentId"
                      value={selectedSpeciality ? String(selectedSpeciality.id) : ""}
                      onValueChange={(v) => {
                        const s = specialityList.find((x) => String(x.id) === v);
                        setPickedSpeciality(s ? s.id : null);
                        f.onChange(s ? String(s.departmentId) : "");
                        setValue("admittingDoctorId", "", { shouldValidate: false });
                      }}
                      options={specialityList.map((s) => ({ value: String(s.id), label: s.name }))}
                      placeholder="Search the specialities"
                    />
                    <FieldError className="text-xs" errors={[errors.departmentId]} />
                  </Field>
                )}
              />
            )}
            {!isEdit && (
              <Controller
                control={control}
                name="admittingDoctorId"
                render={({ field: f }) => (
                  <Field className="gap-1" data-invalid={Boolean(errors.admittingDoctorId)}>
                    <FieldLabel htmlFor="admittingDoctorId" className={`text-xs ${REQUIRED}`}>Admitting doctor</FieldLabel>
                    <SearchableSelect id="admittingDoctorId" value={f.value} onValueChange={f.onChange} options={admittingDoctorOptions} placeholder={selectedSpeciality ? "Search the doctors" : "Choose the department first"} />
                    <FieldError className="text-xs" errors={[errors.admittingDoctorId]} />
                  </Field>
                )}
              />
            )}
            <Controller
              control={control}
              name="referringDoctorName"
              render={({ field: f }) => (
                <Field className="gap-1" data-invalid={Boolean(errors.referringDoctorName)}>
                  <FieldLabel htmlFor="referringDoctorName" className="text-xs">Referring doctor</FieldLabel>
                  <SearchableSelect id="referringDoctorName" value={f.value ? f.value : NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)} noneLabel="Not referred" options={referringOptions} placeholder="Search the doctors" />
                  <FieldError className="text-xs" errors={[errors.referringDoctorName]} />
                </Field>
              )}
            />
            {isEdit && <Pick control={control} name="admissionReason" label="Reason for admission" options={reasonOptions} errors={errors} />}
            {!isEdit && (
              <Controller
                control={control}
                name="bedId"
                render={({ field: f }) => {
                  const bed = (options?.beds ?? []).find((b) => String(b.id) === String(f.value));
                  return (
                    <Field className="gap-1 sm:col-span-2 xl:col-span-1" data-invalid={Boolean(errors.bedId)}>
                      <FieldLabel htmlFor="bedId" className={`text-xs ${REQUIRED}`}>Bed</FieldLabel>
                      <Button id="bedId" type="button" variant="outline" className="h-auto min-h-9 w-full justify-start text-left font-normal whitespace-normal" aria-invalid={Boolean(errors.bedId)} onClick={() => setBedOpen(true)}>
                        <BedDouble />
                        {bed ? `${bed.buildingName} / ${bed.floorName} / ${bed.roomName} · bed ${bed.bedNo} · ${bed.categoryLabel}` : "Choose a bed"}
                      </Button>
                      <FieldDescription className="text-xs">Opens the beds by room. The vacant beds are shown first.</FieldDescription>
                      <FieldError className="text-xs" errors={[errors.bedId]} />
                      <BedPickerDialog
                        open={bedOpen}
                        onOpenChange={setBedOpen}
                        beds={options?.beds ?? []}
                        selectedId={bed?.id}
                        onSelect={(b) => {
                          f.onChange(String(b.id));
                          setBedOpen(false);
                        }}
                      />
                    </Field>
                  );
                }}
              />
            )}
          </CardContent>
        </Card>

        <Card size="sm" className="xl:col-span-2">
          <CardHeader className="border-b">
            <CardTitle>{isEdit ? "Bystander and payment" : "Bystander"}</CardTitle>
            <CardDescription>The primary contact person for this admission (optional).</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {field("bystanderName", "Bystander name", { maxLength: 120 })}
            <Pick control={control} name="bystanderRelationshipId" label="Relationship" options={relationships} errors={errors} required={false} none="Not stated" />
            {field("bystanderMobile", "Bystander mobile", { inputMode: "numeric", maxLength: 15 })}
            <div className="sm:col-span-2">{field("bystanderAddress", "Bystander address", { maxLength: 250 })}</div>
            {isEdit && <Pick control={control} name="insuranceType" label="Payment mode" options={INSURANCE_TYPES} errors={errors} />}
          </CardContent>
        </Card>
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
          {pending ? "Saving..." : isEdit ? "Save changes" : "Admit patient"}
        </Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
      <Dialog open={waitingRequests.length > 0} onOpenChange={(open) => !open && setWaitingRequests([])}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Admission request found</DialogTitle>
            <DialogDescription>{patient?.fullName} already has an admission request from a doctor. Load it into this admission form?</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {waitingRequests.map((r) => (
              <div key={r.id} className="flex flex-col gap-1 rounded-md border bg-muted/40 p-3 text-sm">
                <span className="font-medium">
                  {r.doctorName} · visit {r.visitNo}
                  {r.priority === "URGENT" && <span className="ml-2 text-destructive">Urgent</span>}
                </span>
                <span className="text-muted-foreground">
                  {ADMISSION_TYPES.find((t) => t.value === r.admissionType)?.label ?? r.admissionType}
                  {r.departmentName ? ` · ${r.departmentName}` : ""}
                  {r.reason ? ` · ${r.reason}` : ""}
                </span>
                {r.remarks && <span className="text-xs text-muted-foreground">Remarks: {r.remarks}</span>}
                <Button type="button" size="sm" className="mt-1 w-fit" onClick={() => loadRequest(r)}>
                  Load this request
                </Button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setWaitingRequests([])}>
              Continue without it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
