"use client";

import { Controller, useFieldArray } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Stethoscope } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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

const initials = (name) =>
  String(name ?? "")
    .replace(/^dr\.?\s+/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

// The chosen doctor in one strip (who they are) and, beside it, what the visit costs. Shown only once a doctor is chosen.
function DoctorSummary({ doctors, doctorId, data }) {
  const chosen = doctors.find((d) => String(d.id) === String(doctorId));
  if (!chosen) return null;
  const doctor = data.availability?.doctor ?? null;
  const quote = data.quote;
  const speciality = doctor?.speciality ?? chosen.speciality;
  const details = [doctor?.qualification, speciality, doctor?.registrationNo ? `Reg. ${doctor.registrationNo}` : null].filter(Boolean).join(" · ");
  return (
    <div aria-label="Doctor information" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-md border bg-muted/30 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <Avatar className="size-9">
          {doctor?.photoVersion && <AvatarImage src={`/api/doctors/${doctor.id}/photo?v=${doctor.photoVersion}`} alt="" />}
          <AvatarFallback className="bg-primary/10 text-primary">{initials(chosen.name) || <Stethoscope className="size-4" />}</AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{doctor?.fullName ?? chosen.name}</span>
          {details && <span className="truncate text-xs text-muted-foreground">{details}</span>}
        </div>
      </div>
      <div aria-label="Fees" className="text-xs">
        {data.loadingQuote && <span className="text-muted-foreground">Working out the fees…</span>}
        {data.quoteError && <span role="alert" className="text-destructive">{data.quoteError}</span>}
        {quote && (
          <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
            {quote.registrationFee !== "0.00" && (
              <div className="flex gap-1.5"><dt className="text-muted-foreground">Registration</dt><dd className="font-mono">{formatRupees(quote.registrationFee)}</dd></div>
            )}
            {quote.consultationFee !== "0.00" ? (
              <div className="flex gap-1.5">
                <dt className="text-muted-foreground">Consultation</dt>
                <dd className="font-mono">{formatRupees(quote.consultationFee)}</dd>
              </div>
            ) : (
              quote.freeRevisit && <div className="text-muted-foreground">Free revisit</div>
            )}
            <div className="flex gap-1.5 text-sm font-medium"><dt>Total</dt><dd className="font-mono">{formatRupees(quote.totalAmount)}</dd></div>
          </dl>
        )}
      </div>
    </div>
  );
}

// A clearly visible outline for the payment inputs in both the light and the dark theme (the default input border is faint).
const OUTLINE = "border-foreground/40 dark:border-foreground/45";

// The payment rows of a booking: what was received, by which mode, with a reference for modes that need one. It lives in the card of the
// new-visit form, and in the payment dialog of the registration form (required: true).
//   control, errors, setValue   from useForm        values: the watched `consultation` values        total: the bill, or null
export function PaymentSection({ control, errors, setValue, values, total, required = false, emptyHint = null }) {
  const { fields, append, remove } = useFieldArray({ control, name: "consultation.payments" });
  // What has been typed as payments so far, ignoring rows that are blank or not yet a number.
  const received = sumAmounts((values.payments ?? []).map((p) => (/^\d{1,8}(\.\d{1,2})?$/.test(String(p.amount ?? "").trim()) ? String(p.amount).trim() : "0")));
  const balance = total ? fromPaise(Math.max(toPaise(total) - toPaise(received), 0)) : null;

  return (
    <section aria-label="Payment" className={`flex flex-col gap-3 ${required ? "" : "border-t pt-4"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!required && <h3 className="text-sm font-medium">Payment</h3>}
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

      {fields.length === 0 && <p className="text-xs text-muted-foreground">{emptyHint ?? (required ? "Add the payment received. The patient is registered only after a payment is entered." : "Nothing received yet. The bill stays unpaid and can be paid later.")}</p>}

      {fields.map((row, index) => {
        const mode = values.payments?.[index]?.mode ?? "CASH";
        const rowErr = errors?.consultation?.payments?.[index] ?? {};
        return (
          <div key={row.id} className="grid items-start gap-x-2 gap-y-2 sm:grid-cols-[9rem_9rem_1fr_auto]">
            <Controller
              control={control}
              name={`consultation.payments.${index}.mode`}
              render={({ field }) => (
                <Field className="gap-1">
                  <FieldLabel htmlFor={`payment-mode-${index}`} className={LABEL}>Paid by</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={`payment-mode-${index}`} className={`w-full ${OUTLINE}`}>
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
                  <Input id={`payment-amount-${index}`} className={OUTLINE} inputMode="decimal" autoComplete="off" value={field.value ?? ""} onChange={(e) => field.onChange(e.target.value)} aria-invalid={Boolean(rowErr.amount)} />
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
                    <Input id={`payment-ref-${index}`} className={OUTLINE} autoComplete="off" maxLength={40} value={field.value ?? ""} onChange={(e) => field.onChange(e.target.value)} aria-invalid={Boolean(rowErr.reference)} />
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
  );
}

// The part of a booking form that books the consultation: doctor, date, session, token or time slot, and the payment taken at the desk.
// It lives inside a React Hook Form form whose values hold `consultation` (see consultation-payload.js).
//   control, errors, setValue   from useForm        values: the watched `consultation` values        options: { doctors, today, lastDate, canTakePayments }
//   paymentInDialog: true leaves the payment out of the card (the form asks for it in a dialog when saving)
//   todayOnly: true books for today only: the date field is hidden (the form shows the date itself)
//   compact: true hides the description line   showDoctorInfo: true shows the chosen doctor's details and the fees under the doctor and date   data: what useConsultationData returned         showFees: false hides the fee lines (a free booking has none to pay)
export function ConsultationFields({ control, errors, setValue, values, options, data, compact = false, showDoctorInfo = false, todayOnly = false, paymentInDialog = false }) {
  const err = errors?.consultation ?? {};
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

  const isUnavailable = (s) => s.closed || (s.mode === "TOKEN" ? s.full && !data.availability.canGoOverLimit : s.slotsLeft === 0);
  const sessionDetail = (s) => (s.closed ? "ended" : s.mode === "TOKEN" ? (s.full ? "full" : `token ${s.nextToken}, ${s.tokensLeft} left`) : `${s.slotsLeft} time slots free`);

  return (
    <Card size="sm">
      <CardHeader className="border-b [.border-b]:pb-2">
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 flex-col">
            <CardTitle>Consultation</CardTitle>
            {!compact && <CardDescription>The doctor, the day and the session. The patient gets a token or a time, and pays at the desk.</CardDescription>}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-x-2 gap-y-2 sm:grid-cols-2">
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
          {showDoctorInfo && (
            <Field className="gap-1" data-invalid={Boolean(err.sessionId)}>
              <FieldLabel htmlFor="consultation-session" className={`${LABEL} ${REQUIRED}`}>Session</FieldLabel>
              <Select value={values.sessionId ? String(values.sessionId) : ""} onValueChange={chooseSession} disabled={sessions.length === 0}>
                <SelectTrigger id="consultation-session" className="w-full" aria-invalid={Boolean(err.sessionId)}>
                  <SelectValue placeholder={!values.doctorId ? "Choose the doctor first" : data.loadingAvailability ? "Loading…" : sessions.length === 0 ? "No session on this day" : "Choose the session"} />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => (
                    <SelectItem key={s.sessionId} value={String(s.sessionId)} disabled={isUnavailable(s)}>
                      {s.name} · {s.startTime}–{s.endTime} · {sessionDetail(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError className="text-xs" errors={[err.sessionId]} />
            </Field>
          )}
          {!todayOnly && (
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
          )}
        </div>

        {showDoctorInfo && <DoctorSummary doctors={options.doctors} doctorId={values.doctorId} data={data} />}

        {data.availabilityError && <p role="alert" className="text-sm text-destructive">{data.availabilityError}</p>}

        {values.doctorId && values.visitDate && !data.loadingAvailability && !data.availabilityError && sessions.length === 0 && (
          <p className="text-sm text-muted-foreground">The doctor does not sit on this day. Choose another day or doctor.</p>
        )}

        {!showDoctorInfo && sessions.length > 0 && (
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

        {session?.mode === "TOKEN" && (!showDoctorInfo || session.full) && (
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

        {paymentInDialog ? null : options.canTakePayments ? (
          <PaymentSection control={control} errors={errors} setValue={setValue} values={values} total={total} />
        ) : (
          <p className="border-t pt-3 text-xs text-muted-foreground">Payment is not taken here for your role. The bill stays unpaid until it is collected.</p>
        )}
      </CardContent>
    </Card>
  );
}
