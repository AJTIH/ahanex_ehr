"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { UserRound } from "lucide-react";
import { createEmployeeSchema, updateEmployeeSchema } from "@/features/employee/validations/employee-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { END_REASONS, END_REASON_LABELS } from "@/features/employee/validations/employee-validation";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { addDays, campusToday, termEnd } from "@/features/employee/rules/termRules";
import { checkJoiningDate } from "@/features/employee/rules/joiningDate";
import { ageFromDob } from "@/features/profile/lib/list-rules";
import { createEmployeeAction, updateEmployeeAction } from "../actions/employee-actions";
import { EmployeeInfoDialog } from "./employee-info-dialog";
import { FormerPersonPicker } from "./former-person-picker";
import { LocalityPicker } from "./locality-picker";
import { TermStatusBanner } from "./term-status-banner";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// employee: the existing one when editing (employeeService.get). options: employeeService.formOptions().
// readOnly: the user may see but not change it.
export function EmployeeForm({ employee, options, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(employee);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateEmployeeSchema : createEmployeeSchema),
    defaultValues: {
      fullName: employee?.full_name ?? "",
      mobileNo: employee?.mobile_no ?? "",
      secondaryPhone: "",
      landline: "",
      dateOfBirth: "",
      gender: "",
      bloodGroupId: "",
      religionId: "",
      gradeId: "",
      isDoctor: false,
      doctorTypeId: "",
      permanent: { line1: "", line2: "", pincode: "", localityId: "" },
      present: { line1: "", line2: "", pincode: "", localityId: "" },
      presentSameAsPermanent: false,
      email: employee?.email ?? "",
      organizationId: employee ? String(employee.organization_id) : "",
      employmentCategoryId: "",
      staffGroupId: employee?.staff_group_id == null ? "" : String(employee.staff_group_id),
      previousPersonId: "",
      endReason: "",
      departmentId: employee?.department_id == null ? "" : String(employee.department_id),
      designationId: employee?.designation_id == null ? "" : String(employee.designation_id),
      joinedOn: employee?.joined_on ?? "",
      effectiveFrom: "",
      status: employee?.status ?? "ACTIVE",
      leftOn: employee?.left_on ?? "",
    },
  });

  const typedName = useWatch({ control, name: "fullName" });
  const organizationId = useWatch({ control, name: "organizationId" });
  const departmentId = useWatch({ control, name: "departmentId" });
  const designationId = useWatch({ control, name: "designationId" });
  const status = useWatch({ control, name: "status" });
  const categoryId = useWatch({ control, name: "employmentCategoryId" });
  const joinedOn = useWatch({ control, name: "joinedOn" });
  const dateOfBirth = useWatch({ control, name: "dateOfBirth" });
  const isDoctor = useWatch({ control, name: "isDoctor" });
  const sameAsPermanent = useWatch({ control, name: "presentSameAsPermanent" });
  // The localities picked for the two addresses (shown with their district, state and nation); the form itself keeps only the id.
  const [localities, setLocalities] = useState({ permanent: null, present: null });
  const age = ageFromDob(dateOfBirth, campusToday());

  // A department and a designation belong to one organization.
  const departments = options.departments.filter((d) => String(d.organizationId) === organizationId);
  const designations = options.designations.filter((g) => String(g.organizationId) === organizationId);
  const organizations = isEdit ? options.organizations : options.addOrganizations;
  const orgChanged = isEdit && organizationId !== String(employee.organization_id);
  const placementChanged = isEdit && (orgChanged || departmentId !== String(employee.department_id ?? "") || designationId !== String(employee.designation_id ?? ""));
  const leaving = isEdit && employee.status === "ACTIVE" && status === "LEFT";
  const categories = options.categories ?? [];
  // The entry screen: once a category is chosen, say what this person will be in (a contract? a probation?) and when each ends. Blank joining date = today.
  const chosen = isEdit ? null : categories.find((c) => String(c.id) === categoryId) ?? null;
  const startDay = joinedOn || campusToday();
  const previewTerm = chosen && chosen.termMonths != null ? { stage: chosen.stage, categoryName: chosen.name, termStart: startDay, termEnd: termEnd(startDay, chosen.termMonths) } : null;
  const previewProbation = chosen?.hasProbation && options.probationDays ? { status: "IN_PROGRESS", startedOn: startDay, endsOn: addDays(startDay, options.probationDays - 1) } : null;
  const staffGroups = options.staffGroups ?? [];

  function onSubmit(data) {
    setSubmitError(null);
    // On edit the window applies only when the date is changed (an older date already on file stays valid).
    if (options.joiningWindow && (!isEdit || data.joinedOn !== (employee.joined_on ?? ""))) {
      const { backdateMaxDays, futureMaxDays } = options.joiningWindow;
      const verdict = checkJoiningDate({ joinedOn: data.joinedOn, today: campusToday(), backdateMaxDays, futureMaxDays });
      if (!verdict.ok) {
        setError("joinedOn", { type: "custom", message: verdict.message });
        return;
      }
    }
    startTransition(async () => {
      try {
        // The loaded mobile number / e-mail go along, so the server can tell what this user changed from what was already stale.
        let created = null;
        if (isEdit) await unwrapAction(updateEmployeeAction(employee.id, { ...data, loadedMobileNo: employee.mobile_no ?? "", loadedEmail: employee.email ?? "" }));
        if (!isEdit) created = await unwrapAction(createEmployeeAction(data));
        notifySaved({ entity: "employee", name: data.fullName, isEdit });
        // A new employee goes straight to the profile page to enter the rest of the details.
        router.push(created?.id ? `/hr/employees/${created.id}/profile` : "/hr/employees");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save employee", message);
      }
    });
  }

  // One shadcn Select bound to a form field. `items` are { id, name }.
  const choice = (name, label, items, { placeholder, disabled = false, onPick, required = true } = {}) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(errors[name])}>
          <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
          <Select
            value={field.value || undefined}
            onValueChange={(value) => {
              field.onChange(value);
              onPick?.(value);
            }}
            disabled={readOnly || disabled}
          >
            <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(errors[name])}>
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.id} value={String(item.id)}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError className="text-xs" errors={[errors[name]]} />
        </Field>
      )}
    />
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      {(previewTerm || previewProbation) && <TermStatusBanner term={previewTerm} probation={previewProbation} today={campusToday()} preview />}
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <UserRound className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? employee.full_name : "New employee")}</CardTitle>
              <CardDescription>{isEdit ? `Emp No ${employee.employee_no}` : "The Emp No is generated when you save."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <EmployeeInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-2 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          <Field className="gap-1" data-invalid={Boolean(errors.fullName)}>
            <FieldLabel htmlFor="fullName" className={`text-xs ${REQUIRED}`}>Full name</FieldLabel>
            <Input id="fullName" {...register("fullName")} disabled={readOnly} aria-invalid={Boolean(errors.fullName)} />
            <FieldError className="text-xs" errors={[errors.fullName]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.mobileNo)}>
            <FieldLabel htmlFor="mobileNo" className={`text-xs ${isEdit ? "" : REQUIRED}`}>Mobile number</FieldLabel>
            <Input id="mobileNo" type="tel" {...register("mobileNo")} disabled={readOnly} placeholder={isEdit ? "Optional" : undefined} aria-invalid={Boolean(errors.mobileNo)} />
            <FieldError className="text-xs" errors={[errors.mobileNo]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.email)}>
            <FieldLabel htmlFor="email" className="text-xs">Email</FieldLabel>
            <Input id="email" type="email" {...register("email")} disabled={readOnly} placeholder="Optional" aria-invalid={Boolean(errors.email)} />
            <FieldError className="text-xs" errors={[errors.email]} />
          </Field>

          {isEdit ? (
            <Field className="gap-1">
              <FieldLabel htmlFor="empNo" className="text-xs">Emp No</FieldLabel>
              <Input id="empNo" value={employee.employee_no} disabled readOnly className="font-mono" />
              <FieldDescription className="text-xs">Issued by the system. The Emp No changes at each new term.</FieldDescription>
            </Field>
          ) : (
            <Field className="gap-1">
              <FieldLabel htmlFor="empNo" className="text-xs">Emp No</FieldLabel>
              <Input id="empNo" value="" placeholder="Generated when saved" disabled readOnly />
              <FieldDescription className="text-xs">Generated automatically. Nobody types a number.</FieldDescription>
            </Field>
          )}
          {isEdit ? (
            <Field className="gap-1">
              <FieldLabel htmlFor="category" className="text-xs">Category and term</FieldLabel>
              <Input id="category" value={`${employee.category_name} (${STAGE_LABELS[employee.stage]}) · from ${employee.term_start}${employee.term_end ? ` to ${employee.term_end}` : ""}`} disabled readOnly />
              <FieldDescription className="text-xs">The next term is issued on the Renewals page.</FieldDescription>
            </Field>
          ) : (
            choice("employmentCategoryId", "Employment category", categories.map((c) => ({ id: c.id, name: `${c.name} (${STAGE_LABELS[c.stage]})` })), { placeholder: "Choose a category" })
          )}
          {choice("organizationId", "Organization", organizations, {
            placeholder: "Choose an organization",
            onPick: () => {
              setValue("departmentId", "");
              setValue("designationId", "");
            },
          })}
          <Field className="gap-1" data-invalid={Boolean(errors.joinedOn)}>
            <FieldLabel htmlFor="joinedOn" className="text-xs">Joined on</FieldLabel>
            <Input id="joinedOn" type="date" {...register("joinedOn")} disabled={readOnly} aria-invalid={Boolean(errors.joinedOn)} />
            {options.joiningWindow && (
              <FieldDescription className="text-xs">Up to {options.joiningWindow.backdateMaxDays} days back and {options.joiningWindow.futureMaxDays} days ahead{isEdit ? " (checked when you change the date)." : ". Blank means today."}</FieldDescription>
            )}
            <FieldError className="text-xs" errors={[errors.joinedOn]} />
          </Field>

          {choice("staffGroupId", "Staff group", staffGroups, { placeholder: "Optional", required: false })}
          {!isEdit && !readOnly && <FormerPersonPicker onPick={(person) => setValue("previousPersonId", person ? String(person.personId) : "")} onName={(name) => name && !typedName?.trim() && setValue("fullName", name)} />}
          {choice("departmentId", "Department", departments, { placeholder: organizationId ? "Choose a department" : "Choose an organization first", disabled: !organizationId })}
          {choice("designationId", "Designation", designations, { placeholder: organizationId ? "Choose a designation" : "Choose an organization first", disabled: !organizationId })}
          {isEdit && (
            <Field className="gap-1" data-invalid={Boolean(errors.effectiveFrom)}>
              <FieldLabel htmlFor="effectiveFrom" className={`text-xs ${placementChanged ? REQUIRED : ""}`}>Change effective from</FieldLabel>
              <Input id="effectiveFrom" type="date" {...register("effectiveFrom")} disabled={readOnly || !placementChanged} aria-invalid={Boolean(errors.effectiveFrom)} />
              <FieldDescription className="text-xs">
                Needed only when you change the organization, department or designation.{orgChanged ? " A transfer keeps the same Emp No." : ""} The old placement is kept in the history below.
              </FieldDescription>
              <FieldError className="text-xs" errors={[errors.effectiveFrom]} />
            </Field>
          )}

          {isEdit && (
            <>
              <Controller
                control={control}
                name="status"
                render={({ field }) => (
                  <Field className="gap-1">
                    <FieldLabel htmlFor="status" className={`text-xs ${REQUIRED}`}>Status</FieldLabel>
                    <Select
                      value={field.value}
                      onValueChange={(value) => {
                        field.onChange(value);
                        if (value === "ACTIVE") setValue("leftOn", "");
                      }}
                      disabled={readOnly}
                    >
                      <SelectTrigger id="status" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ACTIVE">Active</SelectItem>
                        {employee.status === "CLOSED" && <SelectItem value="CLOSED">Closed (renewed or converted)</SelectItem>}
                        <SelectItem value="LEFT">Left</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              />
              <Field className="gap-1" data-invalid={Boolean(errors.leftOn)}>
                <FieldLabel htmlFor="leftOn" className={`text-xs ${status === "LEFT" ? REQUIRED : ""}`}>Left on</FieldLabel>
                <Input id="leftOn" type="date" {...register("leftOn")} disabled={readOnly || status !== "LEFT"} aria-invalid={Boolean(errors.leftOn)} />
                <FieldDescription className="text-xs">Required when the status is Left. A person who has left can no longer be chosen as a custodian.</FieldDescription>
                <FieldError className="text-xs" errors={[errors.leftOn]} />
              </Field>
              {leaving && (
                <Controller
                  control={control}
                  name="endReason"
                  render={({ field }) => (
                    <Field className="gap-1" data-invalid={Boolean(errors.endReason)}>
                      <FieldLabel htmlFor="endReason" className={`text-xs ${REQUIRED}`}>Why the employment ended</FieldLabel>
                      <Select value={field.value || undefined} onValueChange={field.onChange} disabled={readOnly}>
                        <SelectTrigger id="endReason" className="w-full" aria-invalid={Boolean(errors.endReason)}>
                          <SelectValue placeholder="Choose a reason" />
                        </SelectTrigger>
                        <SelectContent>
                          {END_REASONS.map((reason) => (
                            <SelectItem key={reason} value={reason}>{END_REASON_LABELS[reason]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldError className="text-xs" errors={[errors.endReason]} />
                    </Field>
                  )}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      {!isEdit && (
        <>
          <Card>
            <CardHeader className="border-b">
              <CardTitle>Personal details</CardTitle>
              <CardDescription>The rest of the profile is completed on the next page.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-x-2 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
              <Field className="gap-1" data-invalid={Boolean(errors.dateOfBirth)}>
                <FieldLabel htmlFor="dateOfBirth" className="text-xs">Date of birth</FieldLabel>
                <Input id="dateOfBirth" type="date" {...register("dateOfBirth")} aria-invalid={Boolean(errors.dateOfBirth)} />
                <FieldError className="text-xs" errors={[errors.dateOfBirth]} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="age" className="text-xs">Age</FieldLabel>
                <Input id="age" value={age === null ? "" : `${age} ${age === 1 ? "year" : "years"}`} placeholder="From the date of birth" disabled readOnly />
              </Field>
              {choice("gender", "Gender", [{ id: "MALE", name: "Male" }, { id: "FEMALE", name: "Female" }, { id: "OTHER", name: "Other" }], { placeholder: "Choose a gender" })}
              {choice("bloodGroupId", "Blood group", options.bloodGroups ?? [], { placeholder: "Choose a blood group" })}
              {choice("religionId", "Religion", options.religions ?? [], { placeholder: "Choose a religion" })}
              {choice("gradeId", "Grade", options.grades ?? [], { placeholder: "Choose a grade" })}
              <Controller
                control={control}
                name="isDoctor"
                render={({ field }) => (
                  <Field orientation="horizontal" className="self-end pb-2">
                    <Checkbox
                      id="isDoctor"
                      checked={Boolean(field.value)}
                      onCheckedChange={(checked) => {
                        field.onChange(checked === true);
                        if (checked !== true) setValue("doctorTypeId", "");
                      }}
                    />
                    <FieldLabel htmlFor="isDoctor" className="text-xs font-normal">This employee is a doctor</FieldLabel>
                  </Field>
                )}
              />
              {isDoctor && choice("doctorTypeId", "Doctor type", options.doctorTypes ?? [], { placeholder: "Choose the doctor type" })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b">
              <CardTitle>Contact numbers</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-x-2 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
              <Field className="gap-1" data-invalid={Boolean(errors.secondaryPhone)}>
                <FieldLabel htmlFor="secondaryPhone" className="text-xs">Secondary phone</FieldLabel>
                <Input id="secondaryPhone" type="tel" {...register("secondaryPhone")} placeholder="Optional" aria-invalid={Boolean(errors.secondaryPhone)} />
                <FieldError className="text-xs" errors={[errors.secondaryPhone]} />
              </Field>
              <Field className="gap-1" data-invalid={Boolean(errors.landline)}>
                <FieldLabel htmlFor="landline" className="text-xs">Landline</FieldLabel>
                <Input id="landline" type="tel" {...register("landline")} placeholder="Optional" aria-invalid={Boolean(errors.landline)} />
                <FieldError className="text-xs" errors={[errors.landline]} />
              </Field>
            </CardContent>
          </Card>

          {["permanent", "present"].map((kind) => {
            const hidden = kind === "present" && sameAsPermanent;
            const fieldErrors = errors[kind] ?? {};
            return (
              <Card key={kind}>
                <CardHeader className="border-b">
                  <CardTitle>{kind === "permanent" ? "Permanent address" : "Present address"}</CardTitle>
                  {kind === "present" && (
                    <CardAction>
                      <Controller
                        control={control}
                        name="presentSameAsPermanent"
                        render={({ field }) => (
                          <Field orientation="horizontal">
                            <Checkbox id="presentSameAsPermanent" checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} />
                            <FieldLabel htmlFor="presentSameAsPermanent" className="text-xs font-normal">Same as permanent</FieldLabel>
                          </Field>
                        )}
                      />
                    </CardAction>
                  )}
                </CardHeader>
                {!hidden && (
                  <CardContent className="grid gap-x-2 gap-y-2 sm:grid-cols-2">
                    <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(fieldErrors.line1)}>
                      <FieldLabel htmlFor={`${kind}-line1`} className={`text-xs ${REQUIRED}`}>Address line 1</FieldLabel>
                      <Input id={`${kind}-line1`} {...register(`${kind}.line1`)} aria-invalid={Boolean(fieldErrors.line1)} />
                      <FieldError className="text-xs" errors={[fieldErrors.line1]} />
                    </Field>
                    <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(fieldErrors.line2)}>
                      <FieldLabel htmlFor={`${kind}-line2`} className="text-xs">Address line 2</FieldLabel>
                      <Input id={`${kind}-line2`} {...register(`${kind}.line2`)} aria-invalid={Boolean(fieldErrors.line2)} />
                      <FieldError className="text-xs" errors={[fieldErrors.line2]} />
                    </Field>
                    <LocalityPicker
                      id={`${kind}-locality`}
                      label="Region (locality)"
                      value={localities[kind]}
                      error={fieldErrors.localityId}
                      onPick={(locality) => {
                        setLocalities((current) => ({ ...current, [kind]: locality }));
                        setValue(`${kind}.localityId`, locality ? String(locality.id) : "", { shouldValidate: true });
                        if (locality?.pincode && !getValues(`${kind}.pincode`)) setValue(`${kind}.pincode`, locality.pincode);
                      }}
                    />
                    <Field className="gap-1" data-invalid={Boolean(fieldErrors.pincode)}>
                      <FieldLabel htmlFor={`${kind}-pincode`} className="text-xs">PIN code</FieldLabel>
                      <Input id={`${kind}-pincode`} inputMode="numeric" maxLength={6} {...register(`${kind}.pincode`)} aria-invalid={Boolean(fieldErrors.pincode)} />
                      <FieldError className="text-xs" errors={[fieldErrors.pincode]} />
                    </Field>
                  </CardContent>
                )}
              </Card>
            );
          })}
        </>
      )}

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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Add employee"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
