"use client";

import { Controller, useFieldArray } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { PAYMENT_MODES } from "../constants/visit-constants";
import { fromPaise, sumAmounts, toPaise } from "../rules/visit-rules";
import { emptyPayment } from "./consultation-payload";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const LABEL = "text-xs";

// The part of a booking form that books the consultation: doctor, date, session, token or time slot, and the payment taken at the desk.
// It lives inside a React Hook Form form whose values hold `consultation` (see consultation-payload.js).
//   control, errors, setValue   from useForm        values: the watched `consultation` values        options: { doctors, today, lastDate, canTakePayments }
//   data: what useConsultationData returned         showFees: false hides the fee lines (a free booking has none to pay)
export function ConsultationFields({ control, errors, setValue, values, options, data }) {
  const err = errors?.consultation ?? {};
  const { fields, append, remove } = useFieldArray({ control, name: "consultation.payments" });

  const sessions = data.availability?.sessions ?? [];
  const session = sessions.find((s) => String(s.sessionId) === String(values.sessionId)) ?? null;
  const total = data.quote?.totalAmount ?? null;

  // The doctor or the day changed: the old session and time no longer mean anything.
  function resetChoice() {
    setValue("consultation.sessionId", "", { shouldValidate: false });
    setValue("consultation.slotStart", "", { shouldValidate: false });
    setValue("consultation.overLimit", false, { shouldValidate: false });
  }

  function chooseSession(sessionId) {
    setValue("consultation.sessionId", sessionId, { shouldValidate: true });
    setValue("consultation.slotStart", "", { shouldValidate: false });
    setValue("consultation.overLimit", false, { shouldValidate: false });
  }

  // What has been typed as payments so far, ignoring rows that are blank or not yet a number.
  const received = sumAmounts((values.payments ?? []).map((p) => (/^\d{1,8}(\.\d{1,2})?$/.test(String(p.amount ?? "").trim()) ? String(p.amount).trim() : "0")));
  const balance = total ? fromPaise(Math.max(toPaise(total) - toPaise(received), 0)) : null;

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Consultation</CardTitle>
        <CardDescription>The doctor, the day and the session. The patient gets a token or a time, and pays at the desk.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Controller
            control={control}
            name="consultation.doctorId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(err.doctorId)}>
                <FieldLabel htmlFor="consultation-doctor" className={`${LABEL} ${REQUIRED}`}>Doctor</FieldLabel>
                <Select
                  value={field.value ? String(field.value) : ""}
                  onValueChange={(value) => {
                    field.onChange(value);
                    resetChoice();
                  }}
                >
                  <SelectTrigger id="consultation-doctor" className="w-full" aria-invalid={Boolean(err.doctorId)}>
                    <SelectValue placeholder="Choose the doctor" />
                  </SelectTrigger>
                  <SelectContent>
                    {options.doctors.map((d) => (
                      <SelectItem key={d.id} value={String(d.id)}>
                        {d.name}
                        {d.speciality ? ` — ${d.speciality}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[err.doctorId]} />
              </Field>
            )}
          />
          <Controller
            control={control}
            name="consultation.visitDate"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(err.visitDate)}>
                <FieldLabel htmlFor="consultation-date" className={`${LABEL} ${REQUIRED}`}>Visit date</FieldLabel>
                <Input
                  id="consultation-date"
                  type="date"
                  min={options.today}
                  max={options.lastDate}
                  value={field.value ?? ""}
                  onChange={(e) => {
                    field.onChange(e.target.value);
                    resetChoice();
                  }}
                  aria-invalid={Boolean(err.visitDate)}
                />
                <FieldError className="text-xs" errors={[err.visitDate]} />
              </Field>
            )}
          />
        </div>

        {data.availabilityError && <p role="alert" className="text-sm text-destructive">{data.availabilityError}</p>}

        {values.doctorId && values.visitDate && !data.loadingAvailability && !data.availabilityError && sessions.length === 0 && (
          <p className="text-sm text-muted-foreground">The doctor does not sit on this day. Choose another day or doctor.</p>
        )}

        {sessions.length > 0 && (
          <Field className="gap-2" data-invalid={Boolean(err.sessionId)}>
            <FieldLabel className={`${LABEL} ${REQUIRED}`}>Session</FieldLabel>
            <RadioGroup value={values.sessionId ? String(values.sessionId) : ""} onValueChange={chooseSession} className="grid gap-2 sm:grid-cols-2" aria-label="Session">
              {sessions.map((s) => {
                const unavailable = s.closed || (s.mode === "TOKEN" ? s.full && !data.availability.canGoOverLimit : s.slotsLeft === 0);
                return (
                  <label
                    key={s.sessionId}
                    htmlFor={`session-${s.sessionId}`}
                    className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm ${unavailable ? "cursor-not-allowed opacity-50" : ""} ${String(values.sessionId) === String(s.sessionId) ? "border-primary bg-primary/5" : ""}`}
                  >
                    <RadioGroupItem value={String(s.sessionId)} id={`session-${s.sessionId}`} disabled={unavailable} className="mt-0.5" />
                    <span className="flex flex-col">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {s.startTime}–{s.endTime} ·{" "}
                        {s.closed ? "ended" : s.mode === "TOKEN" ? (s.full ? "full" : `token ${s.nextToken}, ${s.tokensLeft} left`) : `${s.slotsLeft} time slots free`}
                      </span>
                    </span>
                  </label>
                );
              })}
            </RadioGroup>
            <FieldError className="text-xs" errors={[err.sessionId]} />
          </Field>
        )}

        {session?.mode === "TOKEN" && (
          <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3 text-sm">
            {session.full ? (
              <>
                <p className="text-chart-5">All {session.maxTokens} tokens of this session are given.</p>
                {data.availability.canGoOverLimit && (
                  <Controller
                    control={control}
                    name="consultation.overLimit"
                    render={({ field }) => (
                      <Field orientation="horizontal">
                        <Checkbox id="consultation-over" checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} />
                        <FieldLabel htmlFor="consultation-over" className="text-xs font-normal">Give one more token beyond the limit</FieldLabel>
                      </Field>
                    )}
                  />
                )}
              </>
            ) : (
              <p>
                The patient gets <span className="font-semibold">token {session.nextToken}</span> ({session.tokensLeft} of {session.maxTokens} left).
              </p>
            )}
          </div>
        )}

        {session?.mode === "SLOT" && (
          <Field className="gap-2" data-invalid={Boolean(err.slotStart)}>
            <FieldLabel className={`${LABEL} ${REQUIRED}`}>Time</FieldLabel>
            <div role="radiogroup" aria-label="Time slot" className="flex flex-wrap gap-1.5">
              {session.slots.map((slot) => {
                const disabled = slot.taken || slot.past;
                const chosen = values.slotStart === slot.start;
                return (
                  <Button
                    key={slot.start}
                    type="button"
                    role="radio"
                    aria-checked={chosen}
                    size="sm"
                    variant={chosen ? "default" : "outline"}
                    disabled={disabled}
                    title={slot.taken ? "Taken" : slot.past ? "Already passed" : `${slot.start}–${slot.end}`}
                    onClick={() => setValue("consultation.slotStart", slot.start, { shouldValidate: true })}
                  >
                    {slot.start}
                  </Button>
                );
              })}
            </div>
            <FieldError className="text-xs" errors={[err.slotStart]} />
          </Field>
        )}

        {options.canTakePayments ? (
          <section aria-label="Payment" className="flex flex-col gap-3 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Payment</h3>
              <div className="flex gap-1.5">
                {total && toPaise(total) > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setValue("consultation.payments", [emptyPayment(total)], { shouldValidate: false })}>
                    Pay the full {formatRupees(total)}
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => append(emptyPayment())}>
                  <Plus /> Add payment
                </Button>
              </div>
            </div>

            {fields.length === 0 && <p className="text-xs text-muted-foreground">Nothing received yet. The bill stays unpaid and can be paid later.</p>}

            {fields.map((row, index) => {
              const mode = values.payments?.[index]?.mode ?? "CASH";
              const rowErr = err.payments?.[index] ?? {};
              return (
                <div key={row.id} className="grid items-start gap-x-3 gap-y-2 sm:grid-cols-[9rem_9rem_1fr_auto]">
                  <Controller
                    control={control}
                    name={`consultation.payments.${index}.mode`}
                    render={({ field }) => (
                      <Field className="gap-1">
                        <FieldLabel htmlFor={`payment-mode-${index}`} className={LABEL}>Paid by</FieldLabel>
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger id={`payment-mode-${index}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.values(PAYMENT_MODES).map((m) => (
                              <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    )}
                  />
                  <Controller
                    control={control}
                    name={`consultation.payments.${index}.amount`}
                    render={({ field }) => (
                      <Field className="gap-1" data-invalid={Boolean(rowErr.amount)}>
                        <FieldLabel htmlFor={`payment-amount-${index}`} className={LABEL}>Amount (₹)</FieldLabel>
                        <Input id={`payment-amount-${index}`} inputMode="decimal" autoComplete="off" value={field.value ?? ""} onChange={(e) => field.onChange(e.target.value)} aria-invalid={Boolean(rowErr.amount)} />
                        <FieldError className="text-xs" errors={[rowErr.amount]} />
                      </Field>
                    )}
                  />
                  {PAYMENT_MODES[mode]?.needsReference ? (
                    <Controller
                      control={control}
                      name={`consultation.payments.${index}.reference`}
                      render={({ field }) => (
                        <Field className="gap-1" data-invalid={Boolean(rowErr.reference)}>
                          <FieldLabel htmlFor={`payment-ref-${index}`} className={LABEL}>{PAYMENT_MODES[mode].referenceLabel}</FieldLabel>
                          <Input id={`payment-ref-${index}`} autoComplete="off" maxLength={40} value={field.value ?? ""} onChange={(e) => field.onChange(e.target.value)} aria-invalid={Boolean(rowErr.reference)} />
                          <FieldError className="text-xs" errors={[rowErr.reference]} />
                        </Field>
                      )}
                    />
                  ) : (
                    <span />
                  )}
                  <Button type="button" variant="ghost" size="icon-sm" className="self-end" aria-label={`Remove payment ${index + 1}`} onClick={() => remove(index)}>
                    <Trash2 />
                  </Button>
                </div>
              );
            })}

            {total && (
              <FieldDescription className="text-xs">
                Bill {formatRupees(total)} · received {formatRupees(received)} · balance {formatRupees(balance)}
              </FieldDescription>
            )}
          </section>
        ) : (
          <p className="border-t pt-3 text-xs text-muted-foreground">Payment is not taken here for your role. The bill stays unpaid until it is collected.</p>
        )}
      </CardContent>
    </Card>
  );
}
