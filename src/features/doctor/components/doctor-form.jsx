"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { Stethoscope } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { PhotoEditor } from "@/components/common/photo-editor";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createDoctorSchema, updateDoctorSchema } from "../validations/doctor-validation";
import { createDoctorAction, removeDoctorPhotoAction, updateDoctorAction, uploadDoctorPhotoAction } from "../actions/doctor-actions";
import { doctorsPath } from "../constants/doctor-constants";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const NO_LOGIN = "none";
const NONE = "none";

// A master choice list for a doctor: the active ones, plus the doctor's own current one even if it was deactivated since.
const choices = (list, currentId) => list.filter((o) => o.isActive || o.id === currentId);

// doctor: the existing doctor when editing. users: the logins that can be linked ({ id, username, displayName }). readOnly: may look, not change.
// The photo is added after the doctor exists, on the edit page.
export function DoctorForm({ doctor, users, options = { specialities: [], specializations: [] }, readOnly = false, canEditPhoto = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(doctor);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver((isEdit ? updateDoctorSchema : createDoctorSchema).extend({ userId: z.string().optional(), specialityId: z.string().optional(), specializationId: z.string().optional() })), // the choices are text here; they become numbers below
    defaultValues: {
      fullName: doctor?.fullName ?? "",
      qualification: doctor?.qualification ?? "",
      specialityId: doctor?.specialityId ? String(doctor.specialityId) : NONE,
      specializationId: doctor?.specializationId ? String(doctor.specializationId) : NONE,
      registrationNo: doctor?.registrationNo ?? "",
      mobileNo: doctor?.mobileNo ?? "",
      userId: doctor?.userId ? String(doctor.userId) : NO_LOGIN,
      isActive: doctor ? doctor.isActive : true,
    },
  });
  const typedName = useWatch({ control, name: "fullName" });
  const pickedSpeciality = useWatch({ control, name: "specialityId" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = { ...data, userId: data.userId && data.userId !== NO_LOGIN ? Number(data.userId) : null,
          specialityId: data.specialityId && data.specialityId !== NONE ? Number(data.specialityId) : null,
          specializationId: data.specializationId && data.specializationId !== NONE ? Number(data.specializationId) : null,
        };
        if (isEdit) await unwrapAction(updateDoctorAction(doctor.id, payload));
        else await unwrapAction(createDoctorAction(payload));
        notifySaved({ entity: "doctor", name: data.fullName, isEdit });
        router.push(doctorsPath);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save doctor", message);
      }
    });
  }

  const text = (name, label, props = {}, { required = false, hint } = {}) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
      <Input id={name} {...register(name)} disabled={readOnly} aria-invalid={Boolean(errors[name])} autoComplete="off" {...props} />
      {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            {isEdit ? (
              <PhotoEditor
                className="size-20"
                src={doctor.photoFileName ? `/api/doctors/${doctor.id}/photo?v=${doctor.photoFileName}` : null}
                alt="Doctor photo"
                placeholder={<Stethoscope className="size-8 text-muted-foreground" strokeWidth={1.25} />}
                canEdit={canEditPhoto && !readOnly}
                noun="doctor photo"
                onUpload={(data) => uploadDoctorPhotoAction(doctor.id, data)}
                onRemove={() => removeDoctorPhotoAction(doctor.id)}
              />
            ) : (
              <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Stethoscope className="size-5" />
              </div>
            )}
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? doctor.fullName : "New doctor")}</CardTitle>
              <CardDescription>{isEdit ? "Add a photo with the camera button." : "The photo can be added once the doctor is saved."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Doctors"
              whatIsIt="The doctors who see patients. A doctor is a record of its own: it is not an employee or a login unless you link one."
              whatItsFor="Registration and visits pick the doctor from this list, and the doctor card shows the details and photo. Fees and the weekly schedule (sessions, token or time slot) are set per doctor in their own screens. A doctor is deactivated, not deleted, so old visits keep their history."
              example={<pre className="font-mono text-xs leading-relaxed">{"Dr. A. Kumar   MBBS, MD   General Medicine\nReg. no. KMC 12345   login: akumar"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2">{text("fullName", "Doctor name", { maxLength: 120, placeholder: "Dr. A. Kumar" }, { required: true })}</div>
          {text("qualification", "Qualification", { maxLength: 150, placeholder: "MBBS, MD" })}
          <Controller
            control={control}
            name="specialityId"
            render={({ field }) => (
              <Field className="gap-1">
                <FieldLabel htmlFor="specialityId" className="text-xs">Speciality</FieldLabel>
                <Select value={field.value || NONE} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="specialityId" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not set</SelectItem>
                    {choices(options.specialities, doctor?.specialityId).map((o) => (
                      <SelectItem key={o.id} value={String(o.id)}>{o.name}{o.isActive ? "" : " (no longer in use)"}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">The department, from Masters → Specialities.</FieldDescription>
              </Field>
            )}
          />
          <Controller
            control={control}
            name="specializationId"
            render={({ field }) => (
              <Field className="gap-1">
                <FieldLabel htmlFor="specializationId" className="text-xs">Specialization</FieldLabel>
                <Select value={field.value || NONE} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="specializationId" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not set</SelectItem>
                    {choices(options.specializations, doctor?.specializationId)
                      .filter((o) => !pickedSpeciality || pickedSpeciality === NONE || o.specialityId == null || String(o.specialityId) === pickedSpeciality || o.id === doctor?.specializationId)
                      .map((o) => (
                      <SelectItem key={o.id} value={String(o.id)}>{o.name}{o.isActive ? "" : " (no longer in use)"}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">The kind of doctor, from Masters → Specializations.</FieldDescription>
              </Field>
            )}
          />
          {text("registrationNo", "Registration number", { maxLength: 40, className: "uppercase" }, { hint: "Medical council number." })}
          {text("mobileNo", "Mobile number", { type: "tel", inputMode: "numeric", placeholder: "10 digits" })}

          <Controller
            control={control}
            name="userId"
            render={({ field }) => (
              <Field className="gap-1">
                <FieldLabel htmlFor="userId" className="text-xs">Login</FieldLabel>
                <Select value={field.value || NO_LOGIN} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="userId" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_LOGIN}>No login</SelectItem>
                    {users.map((u) => (
                      <SelectItem key={u.id} value={String(u.id)}>{u.displayName} ({u.username})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">Optional. Lets the doctor see their own visits later.</FieldDescription>
              </Field>
            )}
          />

          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2" data-disabled={readOnly}>
                  <Checkbox id="isActive" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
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
        {!readOnly && (
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create doctor"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
