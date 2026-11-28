"use client";

import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { saveContactSchema } from "@/features/profile/validations/profile-validation";
import { saveContactAction } from "../actions/profile-actions";
import { ProfileSection } from "./profile-section";
import { ProfileLines, nameOf } from "./profile-view";
import { SectionNotice } from "./section-notice";
import { ChoiceField, optionsOf } from "./profile-fields";
import { useSectionSave } from "./use-section-save";

const BLANK_ADDRESS = { line1: "", line2: "", pincode: "", stateId: null, districtId: null, localityId: null };
const addressDefaults = (address) =>
  address
    ? { line1: address.line1 ?? "", line2: address.line2 ?? "", pincode: address.pincode ?? "", stateId: address.stateId ?? null, districtId: address.districtId ?? null, localityId: address.localityId ?? null }
    : { ...BLANK_ADDRESS };
const sameAddress = (a, b) => Boolean(a) && Boolean(b) && Object.keys(BLANK_ADDRESS).every((key) => (a[key] ?? null) === (b[key] ?? null));

const defaultsOf = (data) => {
  const permanent = addressDefaults(data.permanent);
  const present = addressDefaults(data.present);
  return {
    mobileNo: data.mobileNo ?? "",
    email: data.email ?? "",
    phone: data.phone ?? "",
    secondaryPhone: data.secondaryPhone ?? "",
    permanent,
    present,
    // Stored addresses that are the same start with the box ticked.
    sameAsPermanent: sameAddress(data.permanent, data.present),
  };
};

// One address: state, then the districts of that state, then the localities of that district (each list is filtered by the parent link).
function AddressFields({ control, register, setValue, errors, prefix, legend, disabled, masters }) {
  const stateId = useWatch({ control, name: `${prefix}.stateId` });
  const districtId = useWatch({ control, name: `${prefix}.districtId` });
  const districts = masters.districts.filter((row) => stateId !== null && stateId !== undefined && row.parentId === stateId);
  const localities = masters.localities.filter((row) => districtId !== null && districtId !== undefined && row.parentId === districtId);
  const fieldErrors = errors?.[prefix] ?? {};
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(fieldErrors.line1)}>
          <FieldLabel htmlFor={`contact-${prefix}-line1`} className="text-xs">Address line 1</FieldLabel>
          <Input id={`contact-${prefix}-line1`} {...register(`${prefix}.line1`)} disabled={disabled} aria-invalid={Boolean(fieldErrors.line1)} />
          <FieldError className="text-xs" errors={[fieldErrors.line1]} />
        </Field>
        <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(fieldErrors.line2)}>
          <FieldLabel htmlFor={`contact-${prefix}-line2`} className="text-xs">Address line 2</FieldLabel>
          <Input id={`contact-${prefix}-line2`} {...register(`${prefix}.line2`)} disabled={disabled} aria-invalid={Boolean(fieldErrors.line2)} />
          <FieldError className="text-xs" errors={[fieldErrors.line2]} />
        </Field>
        <ChoiceField
          control={control}
          name={`${prefix}.stateId`}
          id={`contact-${prefix}-state`}
          label="State"
          numeric
          options={optionsOf(masters.states)}
          error={fieldErrors.stateId}
          disabled={disabled}
          onChange={() => {
            setValue(`${prefix}.districtId`, null, { shouldDirty: true });
            setValue(`${prefix}.localityId`, null, { shouldDirty: true });
          }}
        />
        <ChoiceField
          control={control}
          name={`${prefix}.districtId`}
          id={`contact-${prefix}-district`}
          label="District"
          numeric
          options={optionsOf(districts)}
          error={fieldErrors.districtId}
          disabled={disabled || stateId === null || stateId === undefined}
          onChange={() => setValue(`${prefix}.localityId`, null, { shouldDirty: true })}
        />
        <ChoiceField
          control={control}
          name={`${prefix}.localityId`}
          id={`contact-${prefix}-locality`}
          label="Locality"
          numeric
          options={optionsOf(localities)}
          error={fieldErrors.localityId}
          disabled={disabled || districtId === null || districtId === undefined}
        />
        <Field className="gap-1" data-invalid={Boolean(fieldErrors.pincode)}>
          <FieldLabel htmlFor={`contact-${prefix}-pincode`} className="text-xs">PIN code</FieldLabel>
          <Input id={`contact-${prefix}-pincode`} inputMode="numeric" maxLength={6} {...register(`${prefix}.pincode`)} disabled={disabled} aria-invalid={Boolean(fieldErrors.pincode)} />
          <FieldError className="text-xs" errors={[fieldErrors.pincode]} />
        </Field>
      </div>
    </FieldSet>
  );
}

// data: profileService.get(...).contact; masters: { states, districts, localities } (each { id, name, parentId }).
export function SectionContact({ personId, data, masters, readOnly = false }) {
  const { register, handleSubmit, control, reset, getValues, setValue, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(saveContactSchema),
    defaultValues: defaultsOf(data),
  });
  const save = useSectionSave({ save: (payload) => saveContactAction(personId, payload), updatedAt: data.updatedAt, isDirty });
  const same = useWatch({ control, name: "sameAsPermanent" });
  const permanent = useWatch({ control, name: "permanent" });

  useEffect(() => {
    if (save.version > 0) reset(defaultsOf(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a changed section token resets the form, never a re-render of the page
  }, [save.version]);

  // While the box is ticked the present address follows the permanent one (the server copies it again on save).
  useEffect(() => {
    if (same && !readOnly) setValue("present", { ...addressDefaults(permanent) }, { shouldDirty: true });
  }, [same, permanent, readOnly, setValue]);

  const onSubmit = (values) => save.submit(values, { onSaved: () => reset(getValues()) });

  const addressText = (address) =>
    address
      ? [address.line1, address.line2, nameOf(masters.localities, address.localityId), nameOf(masters.districts, address.districtId), nameOf(masters.states, address.stateId), address.pincode].filter(Boolean).join(", ")
      : null;
  const permanentText = addressText(data.permanent);
  const view = (
    <ProfileLines
      lines={[
        { text: [data.mobileNo, data.email, data.phone && `Landline ${data.phone}`, data.secondaryPhone && `Secondary ${data.secondaryPhone}`].filter(Boolean).join(" · "), tone: "strong" },
        { text: permanentText ? `Permanent address: ${permanentText}` : null },
        { text: sameAddress(data.permanent, data.present) ? "Present address: same as the permanent address" : data.present ? `Present address: ${addressText(data.present)}` : null },
      ]}
    />
  );

  return (
    <ProfileSection
      id="contact"
      title="Contact and address"
      description="How to reach the person, and where they live."
      readOnly={readOnly}
      dirty={isDirty}
      saving={save.pending}
      savedAt={save.savedAt}
      onSubmit={handleSubmit(onSubmit)}
      onCancel={() => reset(defaultsOf(data))}
      view={view}
    >
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field className="gap-1" data-invalid={Boolean(errors.mobileNo)}>
          <FieldLabel htmlFor="contact-mobileNo" className="text-xs">Mobile number</FieldLabel>
          <Input id="contact-mobileNo" type="tel" inputMode="tel" {...register("mobileNo")} disabled={readOnly} aria-invalid={Boolean(errors.mobileNo)} />
          <FieldError className="text-xs" errors={[errors.mobileNo]} />
        </Field>
        <Field className="gap-1" data-invalid={Boolean(errors.email)}>
          <FieldLabel htmlFor="contact-email" className="text-xs">Email</FieldLabel>
          <Input id="contact-email" type="email" {...register("email")} disabled={readOnly} aria-invalid={Boolean(errors.email)} />
          <FieldError className="text-xs" errors={[errors.email]} />
        </Field>
        <Field className="gap-1" data-invalid={Boolean(errors.phone)}>
          <FieldLabel htmlFor="contact-phone" className="text-xs">Landline</FieldLabel>
          <Input id="contact-phone" type="tel" inputMode="tel" {...register("phone")} disabled={readOnly} aria-invalid={Boolean(errors.phone)} />
          <FieldError className="text-xs" errors={[errors.phone]} />
        </Field>
        <Field className="gap-1" data-invalid={Boolean(errors.secondaryPhone)}>
          <FieldLabel htmlFor="contact-secondaryPhone" className="text-xs">Secondary phone</FieldLabel>
          <Input id="contact-secondaryPhone" type="tel" inputMode="tel" {...register("secondaryPhone")} disabled={readOnly} aria-invalid={Boolean(errors.secondaryPhone)} />
          <FieldError className="text-xs" errors={[errors.secondaryPhone]} />
        </Field>
      </div>

      <AddressFields control={control} register={register} setValue={setValue} errors={errors} prefix="permanent" legend="Permanent address" disabled={readOnly} masters={masters} />

      <Controller
        control={control}
        name="sameAsPermanent"
        render={({ field }) => (
          <Field orientation="horizontal" className="self-start" data-disabled={readOnly}>
            <Checkbox id="contact-sameAsPermanent" checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
            <FieldLabel htmlFor="contact-sameAsPermanent" className="text-xs font-normal">Same as permanent</FieldLabel>
          </Field>
        )}
      />

      <AddressFields control={control} register={register} setValue={setValue} errors={errors} prefix="present" legend="Present address" disabled={readOnly || Boolean(same)} masters={masters} />
      <SectionNotice conflict={save.conflict} error={save.error} onReload={save.reload} />
    </ProfileSection>
  );
}
