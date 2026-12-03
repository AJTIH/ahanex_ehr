"use client";

import { useEffect } from "react";
import { Baby } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PREG_APPLICABLE, PREG_COMPLICATIONS, PREG_HIGH_RISK, PREG_STATUS, PREG_TEST } from "../constants/assessment-constants";
import { eddFromLmp, gestationalAge } from "../rules/assessment-rules";
import { AreaField, LABEL, RadioColumn, TextField } from "./assessment-fields";

// The pregnancy assessment (shown for female patients only). The EDD follows the LMP
// (LMP + 280 days) until the nurse types another date; the gestational age is calculated from the LMP on the day of the visit.
//   values: the watched form values    visitDate: YYYY-MM-DD
export function PregnancySection({ control, register, errors, values, setValue, getValues, visitDate }) {
  const applicable = values.pregApplicable;
  const lmp = values.pregLmp;
  const age = gestationalAge(lmp, visitDate);
  const autoEdd = eddFromLmp(lmp);

  // Screening marked "No": the status is Not applicable.
  useEffect(() => {
    if (applicable === "NO" && getValues("pregStatus") !== "NOT_APPLICABLE") setValue("pregStatus", "NOT_APPLICABLE");
  }, [applicable, getValues, setValue]);

  // The EDD follows the LMP while it is blank or still the date the previous LMP gave.
  const lmpField = register("pregLmp", {
    onChange: (e) => {
      const previousAuto = eddFromLmp(getValues("pregLmp"));
      const current = getValues("pregEdd");
      const next = eddFromLmp(e.target.value);
      if (!current || current === previousAuto || current === eddFromLmp(lmp)) setValue("pregEdd", next ?? "", { shouldDirty: true });
    },
  });

  const number = (name, label) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
      <Input id={name} inputMode="numeric" autoComplete="off" {...register(name)} aria-invalid={Boolean(errors[name])} />
      <FieldError className="text-xs dark:text-stone-100" errors={[errors[name]]} />
    </Field>
  );

  return (
    <Card size="sm" id="assess-pregnancy" className="scroll-mt-4">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b">
        <CardTitle className="flex items-center gap-2"><Baby className="size-4" aria-hidden="true" /> Pregnancy assessment</CardTitle>
        <CardDescription>For female patients only.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-5">
          <RadioColumn control={control} name="pregApplicable" label="Pregnancy screening applicable" options={PREG_APPLICABLE} />
          {applicable !== "NO" && (
            <>
              <div className="flex flex-col gap-1">
                <RadioColumn control={control} name="pregStatus" label="Pregnancy status" options={PREG_STATUS} />
                <FieldError className="text-xs dark:text-stone-100" errors={[errors.pregStatus]} />
              </div>
              <RadioColumn control={control} name="pregHighRisk" label="High-risk pregnancy" options={PREG_HIGH_RISK} />
              <RadioColumn control={control} name="pregTest" label="Pregnancy test" options={PREG_TEST} />
              <RadioColumn control={control} name="pregComplications" label="Previous pregnancy complications" options={PREG_COMPLICATIONS} />
            </>
          )}
        </div>

        {applicable !== "NO" && (
          <>
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="gap-1" data-invalid={Boolean(errors.pregLmp)}>
                <FieldLabel htmlFor="pregLmp" className={LABEL}>Last menstrual period (LMP)</FieldLabel>
                <Input id="pregLmp" type="date" max={visitDate} {...lmpField} aria-invalid={Boolean(errors.pregLmp)} />
                <FieldError className="text-xs dark:text-stone-100" errors={[errors.pregLmp]} />
              </Field>
              <Field className="gap-1" data-invalid={Boolean(errors.pregEdd)}>
                <FieldLabel htmlFor="pregEdd" className={LABEL}>Expected date of delivery (EDD)</FieldLabel>
                <Input id="pregEdd" type="date" {...register("pregEdd")} aria-invalid={Boolean(errors.pregEdd)} />
                <FieldDescription className="text-xs">{autoEdd ? "Calculated from the LMP; you can change it." : "Filled from the LMP, or type it."}</FieldDescription>
                <FieldError className="text-xs dark:text-stone-100" errors={[errors.pregEdd]} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="pregGa" className={LABEL}>Gestational age</FieldLabel>
                <Input id="pregGa" readOnly tabIndex={-1} placeholder="From the LMP" value={age ? `${age.weeks} weeks ${age.days} days` : ""} />
              </Field>
              <Field className="gap-1" data-invalid={Boolean(errors.pregTestDate)}>
                <FieldLabel htmlFor="pregTestDate" className={LABEL}>Pregnancy test date</FieldLabel>
                <Input id="pregTestDate" type="date" max={visitDate} {...register("pregTestDate")} aria-invalid={Boolean(errors.pregTestDate)} />
                <FieldError className="text-xs dark:text-stone-100" errors={[errors.pregTestDate]} />
              </Field>
            </div>

            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
              {number("pregGravida", "Gravida (pregnancies)")}
              {number("pregPara", "Para (deliveries)")}
              {number("pregLivingChildren", "Living children")}
              {number("pregAbortions", "Abortions")}
            </div>

            {values.pregComplications === "YES" && (
              <TextField register={register} errors={errors} name="pregComplicationsDetails" label="Previous complications (details)" maxLength={500} />
            )}
            <AreaField register={register} errors={errors} name="pregRemarks" label="Remarks" maxLength={1000} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
