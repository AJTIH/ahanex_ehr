"use client";

import { useEffect, useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { useRouter } from "next/navigation";
import { UserRound } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { Checkbox } from "@/components/ui/checkbox";
import { isValidMobile } from "../rules/patient-normalize";
import { checkPatientDuplicatesAction, registerPatientAction, updatePatientAction } from "../actions/patient-actions";
import { emptyConsultation } from "@/features/visit/components/consultation-payload";
import { ConsultationFields } from "@/features/visit/components/consultation-fields";
import { DoctorInfoCard } from "@/features/visit/components/doctor-info-card";
import { useConsultationData } from "@/features/visit/components/use-consultation-data";
import { EMPTY_VALUES, patientEditResolver, patientFormResolver, toDuplicatePayload, toRegisterPayload } from "./patient-form-payload";
import { PatientDuplicatePanel } from "./patient-duplicate-panel";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const LABEL = "text-xs";
const CHECK_DELAY_MS = 500;

// Register a patient (plan section 5.3). Everything is typed text; the payload and the validation come from patient-form-payload.js
// (the server's own zod schema), so the messages match. After the name, mobile number and birth date or age are filled in, the
// form asks the server for possible duplicates; a strong match must be confirmed before it will save.
// options: { categories: [{id, name}], relationships: [{id, name}] }.
// initial: { id, uhid, values } to edit an existing patient (values from toFormValues); the duplicate panel is then off, because the
// patient already has a UHID and editing never creates a second record.
// booking: { doctors, today, lastDate, canTakePayments } to register (the Consultation card and the doctor card); null when editing.
// canOpenRecord: the user may open the patient record page; without it saving returns to the list instead.
export function PatientForm({ options, initial = null, booking = null, canOpenRecord = true }) {
  const isEdit = Boolean(initial);
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [found, setFound] = useState({ key: null, list: [] });
  const [confirmed, setConfirmed] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    setError,
    formState: { errors },
  } = useForm({
    resolver: isEdit ? patientEditResolver : patientFormResolver,
    defaultValues: initial?.values ?? { ...EMPTY_VALUES, consultation: emptyConsultation(booking?.today ?? "") },
  });

  const values = useWatch({ control });
  const dobMode = values.dobMode ?? "dob";
  const today = new Date().toISOString().slice(0, 10);
  const consultation = values.consultation ?? emptyConsultation();
  const consult = useConsultationData({ doctorId: consultation.doctorId, visitDate: consultation.visitDate, categoryId: values.categoryId, withRegistration: true });
  const hasSavedContact = isEdit && Boolean(initial.values.emergencyContact.contactName);
  const removeContact = hasSavedContact && Boolean(values.removeEmergencyContact);

  // The live duplicate check: waits until the three facts are complete, then asks the server. The answer is kept with the
  // values it was asked about, so an old answer is never shown for different values (and a stale reply is simply ignored).
  const checkKey = JSON.stringify([values.fullName, values.mobileNo, dobMode, values.dateOfBirth, values.ageYears]);
  const ready =
    (values.fullName ?? "").trim().length >= 2 &&
    isValidMobile(values.mobileNo ?? "") &&
    (dobMode === "dob" ? Boolean(values.dateOfBirth) : String(values.ageYears ?? "").trim() !== "");
  // Editing: ask only once the name, mobile number or birth date differ from what was saved (the saved values are not a duplicate of themselves).
  const initialKey = initial ? JSON.stringify([initial.values.fullName, initial.values.mobileNo, initial.values.dobMode, initial.values.dateOfBirth, initial.values.ageYears]) : null;
  const worthChecking = ready && (!isEdit || checkKey !== initialKey);
  useEffect(() => {
    if (!worthChecking) return undefined;
    const timer = setTimeout(async () => {
      try {
        const list = await unwrapAction(checkPatientDuplicatesAction({ ...toDuplicatePayload(values), ...(isEdit ? { excludePatientId: initial.id } : {}) }));
        setFound({ key: checkKey, list });
      } catch {
        setFound({ key: checkKey, list: [] }); // the panel is a help; saving still checks on the server
      }
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `checkKey` carries exactly the values the check reads
  }, [checkKey, worthChecking]);
  const duplicates = worthChecking && found.key === checkKey ? found.list : [];

  const strong = duplicates.some((d) => d.level === "STRONG");

  function onSubmit(data) {
    setSubmitError(null);
    if (!isEdit && strong && !confirmed) {
      setSubmitError("A patient with this mobile number and name may already be registered. Tick the box above to register anyway.");
      return;
    }
    if (!isEdit) {
      // A session that works by time needs a time chosen before anything is sent.
      const session = consult.availability?.sessions.find((s) => String(s.sessionId) === String(consultation.sessionId));
      if (session?.mode === "SLOT" && !consultation.slotStart) {
        setError("consultation.slotStart", { type: "validation", message: "Choose a time." });
        return;
      }
    }
    startTransition(async () => {
      try {
        if (isEdit) {
          await unwrapAction(updatePatientAction(initial.id, toRegisterPayload(data)));
          notifySaved({ entity: "patient", name: initial.uhid, isEdit: true });
          router.push(canOpenRecord ? `/clinic/patients/${initial.id}` : `/clinic/patients?q=${encodeURIComponent(initial.uhid)}`);
          return;
        }
        const result = await unwrapAction(registerPatientAction(toRegisterPayload(data, { confirmDuplicate: strong && confirmed })));
        notifySaved({ entity: "patient", name: `${result.uhid} · ${result.visit.tokenNo ? `token ${result.visit.tokenNo}` : `${result.visit.slotStart}`}`, isEdit: false });
        router.push(canOpenRecord ? `/clinic/patients/${result.id}?tab=visits` : `/clinic/patients?q=${encodeURIComponent(result.uhid)}`);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError(isEdit ? "Couldn't save patient" : "Couldn't register patient", message);
      }
    });
  }

  const field = (name, label, props = {}, { required = false, hint } = {}) => {
    const error = name.split(".").reduce((node, key) => node?.[key], errors);
    return (
      <Field className="gap-1" data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={name} className={`${LABEL} ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
        <Input id={name} {...register(name)} aria-invalid={Boolean(error)} {...props} />
        {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
        <FieldError className="text-xs" errors={[error]} />
      </Field>
    );
  };

  const select = (name, label, items, placeholder, { required = false } = {}) => {
    const error = name.split(".").reduce((node, key) => node?.[key], errors);
    return (
      <Controller
        control={control}
        name={name}
        render={({ field: f }) => (
          <Field className="gap-1" data-invalid={Boolean(error)}>
            <FieldLabel htmlFor={name} className={`${LABEL} ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
            <Select value={f.value ? String(f.value) : ""} onValueChange={f.onChange}>
              <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(error)}>
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent>
                {items.map((item) => (
                  <SelectItem key={item.value} value={String(item.value)}>{item.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError className="text-xs" errors={[error]} />
          </Field>
        )}
      />
    );
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />

      <div className={isEdit ? undefined : "grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start"}>
      <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <UserRound className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{values.fullName?.trim() || (isEdit ? "Patient" : "New patient")}</CardTitle>
              <CardDescription>{isEdit ? `UHID ${initial.uhid}` : "The UHID is issued when you save."}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2">{field("fullName", "Full name", { autoComplete: "off", maxLength: 120 }, { required: true })}</div>
          {select("gender", "Gender", [{ value: "MALE", label: "Male" }, { value: "FEMALE", label: "Female" }, { value: "OTHER", label: "Other" }], "Choose", { required: true })}

          <Field className="gap-1 sm:col-span-2 lg:col-span-1">
            <FieldLabel className={LABEL}>Age is known as</FieldLabel>
            <Controller
              control={control}
              name="dobMode"
              render={({ field: f }) => (
                <RadioGroup value={f.value} onValueChange={f.onChange} className="flex gap-4" aria-label="How the age is known">
                  <Field orientation="horizontal" className="w-auto">
                    <RadioGroupItem value="dob" id="dobMode-dob" />
                    <FieldLabel htmlFor="dobMode-dob" className="text-xs font-normal">I know the date of birth</FieldLabel>
                  </Field>
                  <Field orientation="horizontal" className="w-auto">
                    <RadioGroupItem value="age" id="dobMode-age" />
                    <FieldLabel htmlFor="dobMode-age" className="text-xs font-normal">Only the age</FieldLabel>
                  </Field>
                </RadioGroup>
              )}
            />
          </Field>
          {dobMode === "dob"
            ? field("dateOfBirth", "Date of birth", { type: "date", max: today }, { required: true })
            : field("ageYears", "Age in years", { type: "number", min: 0, max: 120, inputMode: "numeric" }, { required: true, hint: "Saved as an estimated birth date (1 January of that year)." })}
          {select("categoryId", "Patient category", options.categories.map((c) => ({ value: c.id, label: c.name })), "Choose", { required: true })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>Contact</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {field("mobileNo", "Mobile number", { type: "tel", inputMode: "numeric", autoComplete: "off", placeholder: "10 digits" }, { required: true })}
          {field("altMobileNo", "Alternate mobile", { type: "tel", inputMode: "numeric", autoComplete: "off" })}
          {field("email", "Email", { type: "email", autoComplete: "off" })}
        </CardContent>
      </Card>

      <PatientDuplicatePanel duplicates={duplicates} confirmed={confirmed} onConfirmedChange={setConfirmed} warnOnly={isEdit} />

      <Card>
        <CardHeader className="border-b">
          <CardTitle>Address</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2">{field("address.line1", "Address line 1", { autoComplete: "off" }, { required: true })}</div>
          {field("address.line2", "Address line 2", { autoComplete: "off" })}
          {field("address.city", "City / town")}
          {field("address.district", "District")}
          {field("address.state", "State")}
          {field("address.pincode", "Pincode", { inputMode: "numeric", maxLength: 6 })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>Emergency contact</CardTitle>
          <CardDescription>Optional. If you fill one field, fill all three.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {field("emergencyContact.contactName", "Contact name", { autoComplete: "off", disabled: removeContact })}
          {select("emergencyContact.relationshipId", "Relationship", options.relationships.map((r) => ({ value: r.id, label: r.name })), "Choose")}
          {field("emergencyContact.mobileNo", "Contact mobile", { type: "tel", inputMode: "numeric", autoComplete: "off", placeholder: "10 digits", disabled: removeContact })}
          {hasSavedContact && (
            <Controller
              control={control}
              name="removeEmergencyContact"
              render={({ field: f }) => (
                <Field orientation="horizontal" className="sm:col-span-2 lg:col-span-3">
                  <Checkbox id="removeEmergencyContact" checked={Boolean(f.value)} onCheckedChange={(checked) => f.onChange(checked === true)} />
                  <FieldLabel htmlFor="removeEmergencyContact" className="text-xs font-normal">Remove this emergency contact from the record</FieldLabel>
                </Field>
              )}
            />
          )}
        </CardContent>
      </Card>

      {!isEdit && booking && <ConsultationFields control={control} errors={errors} setValue={setValue} values={consultation} options={booking} data={consult} />}
      </div>
      {!isEdit && booking && (
        <aside className="lg:sticky lg:top-4">
          <DoctorInfoCard doctors={booking.doctors} doctorId={consultation.doctorId} data={consult} />
        </aside>
      )}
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
          {pending ? "Saving..." : isEdit ? "Save changes" : "Register patient"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
