"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { addChartEntryAction, closeChartEntryAction } from "../actions/ip-chart-actions";
import { entrySchemas } from "../validations/chart-validation";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const blankValue = (f, today) => (f.type === "boolean" ? false : f.defaultToday ? today : "");

// One form for every section, built from the section's field list (the server validates with the same list).
//   section: an entry of CHART_SECTIONS    admission: { id, ipNo }    today: "YYYY-MM-DD"
export function ChartEntryDialog({ section, admission, today, onClose }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(entrySchemas[section.key]),
    defaultValues: { ...Object.fromEntries(section.fields.map((f) => [f.name, blankValue(f, today)])), recordedDate: "", recordedTime: "" },
  });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(addChartEntryAction(admission.id, section.key, { ...data, recordedDate: data.recordedDate ?? "", recordedTime: data.recordedTime ?? "" }));
        notifySaved({ entity: section.noun, name: admission.ipNo, isEdit: false });
        onClose();
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError(`Couldn't save the ${section.noun}`, message);
      }
    });
  }

  const input = (f) => {
    const error = errors[f.name];
    const label = (
      <FieldLabel htmlFor={`f-${f.name}`} className={`text-xs ${f.required ? REQUIRED : ""}`}>
        {f.label}
        {f.unit ? ` (${f.unit})` : ""}
      </FieldLabel>
    );
    if (f.type === "boolean") {
      return (
        <Controller
          key={f.name}
          control={control}
          name={f.name}
          render={({ field }) => (
            <Field orientation="horizontal">
              <Checkbox id={`f-${f.name}`} checked={Boolean(field.value)} onCheckedChange={(c) => field.onChange(c === true)} />
              <FieldLabel htmlFor={`f-${f.name}`} className="text-xs font-normal">{f.label}</FieldLabel>
            </Field>
          )}
        />
      );
    }
    if (f.type === "select") {
      return (
        <Controller
          key={f.name}
          control={control}
          name={f.name}
          render={({ field }) => (
            <Field className={`gap-1 ${f.wide ? "sm:col-span-2" : ""}`} data-invalid={Boolean(error)}>
              {label}
              <Select value={field.value || ""} onValueChange={field.onChange}>
                <SelectTrigger id={`f-${f.name}`} className="w-full" aria-invalid={Boolean(error)}>
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  {f.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError className="text-xs" errors={[error]} />
            </Field>
          )}
        />
      );
    }
    const common = { id: `f-${f.name}`, ...register(f.name), "aria-invalid": Boolean(error) };
    return (
      <Field key={f.name} className={`gap-1 ${f.wide ? "sm:col-span-2" : ""}`} data-invalid={Boolean(error)}>
        {label}
        {f.type === "textarea" ? (
          <Textarea rows={3} maxLength={f.maxLength} {...common} />
        ) : f.type === "date" ? (
          <Input type="date" {...common} />
        ) : (
          <Input autoComplete="off" inputMode={f.type === "integer" ? "numeric" : f.type === "decimal" ? "decimal" : undefined} maxLength={f.type === "text" ? f.maxLength : undefined} {...common} />
        )}
        <FieldError className="text-xs" errors={[error]} />
      </Field>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3" noValidate>
          <SavingOverlay show={pending} />
          <DialogHeader>
            <DialogTitle>
              {section.title}: add {section.noun === "observation" ? "an" : "a"} {section.noun}
            </DialogTitle>
            <DialogDescription>{admission.ipNo}. An entry is never edited later; a wrong one is corrected with a new entry.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
            {section.timed && (
              <>
                <Field className="gap-1" data-invalid={Boolean(errors.recordedDate)}>
                  <FieldLabel htmlFor="f-recordedDate" className="text-xs">Date</FieldLabel>
                  <Input id="f-recordedDate" type="date" max={today} {...register("recordedDate")} />
                  <FieldDescription className="text-xs">Leave the date and time empty for now.</FieldDescription>
                  <FieldError className="text-xs" errors={[errors.recordedDate]} />
                </Field>
                <Field className="gap-1" data-invalid={Boolean(errors.recordedTime)}>
                  <FieldLabel htmlFor="f-recordedTime" className="text-xs">Time</FieldLabel>
                  <Input id="f-recordedTime" type="time" {...register("recordedTime")} />
                  <FieldError className="text-xs" errors={[errors.recordedTime]} />
                </Field>
              </>
            )}
            {section.fields.map(input)}
          </div>
          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Ends a closable entry (a diet order, a care-plan item) with an optional note.
export function CloseEntryDialog({ section, admission, entry, onClose }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(closeChartEntryAction(admission.id, section.key, entry.id, { note }));
        notifySaved({ entity: section.noun, name: admission.ipNo, isEdit: true });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(`Couldn't ${section.closable.label.toLowerCase()} the ${section.noun}`, message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>
              {section.closable.label} this {section.noun}?
            </DialogTitle>
            <DialogDescription>It stays on the chart as {section.closable.doneLabel.toLowerCase()}, with your note.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="closeNote" className="text-xs">Note (optional)</FieldLabel>
            <Textarea id="closeNote" rows={2} maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} />
            {error && <FieldError className="text-xs">{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : section.closable.label}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
