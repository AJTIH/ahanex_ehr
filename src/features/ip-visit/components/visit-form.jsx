"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { newRequestId } from "@/features/ip-service/components/service-grid";
import { paths as servicePaths } from "@/features/ip-service/constants/service-constants";
import { rowLine } from "@/features/ip-service/rules/service-batch-rules";
import { enterVisitAction } from "../actions/ip-visit-actions";
import { DIRECT_FEES } from "../constants/visit-constants";

// A visit type's value in the picker: "d:NEW" (a direct consultation fee) or "p:12" (a procedure of a visit category).
const isDirect = (type) => type.startsWith("d:");

// What the amount starts as: the fee master's for the doctor, or the procedure's rate.
function defaultRate(type, doctorId, fees, visitTypes) {
  if (!type) return "";
  if (isDirect(type)) return fees[doctorId]?.[type.slice(2)] ?? "";
  return visitTypes.find((t) => `p:${t.id}` === type)?.rate ?? "";
}

// The amount after the discount, for the screen only (the server works it out again).
function preview(rate, percent) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(rate.trim())) return null;
  const valid = /^\d{1,3}(\.\d{1,2})?$/.test(percent.trim()) && Number(percent) > 0 && Number(percent) <= 100;
  return rowLine({ rate: rate.trim(), quantity: 1, discountPercent: valid ? percent.trim() : null });
}

export function VisitForm({ admission, visitTypes, doctors, fees, rights, today }) {
  const router = useRouter();
  const consultant = doctors.some((d) => d.id === admission.consultantDoctorId) ? String(admission.consultantDoctorId) : "";
  const [type, setType] = useState("");
  const [doctorId, setDoctorId] = useState(consultant);
  const [at, setAt] = useState("");
  const [rate, setRate] = useState("");
  const [percent, setPercent] = useState("");
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const [pending, startTransition] = useTransition();

  const procedure = visitTypes.find((t) => `p:${t.id}` === type) ?? null;
  const line = preview(rate, rights.discount ? percent : "");
  const options = [
    ...Object.values(DIRECT_FEES).map((f) => ({ value: `d:${f.value}`, label: f.name })),
    ...visitTypes.map((t) => ({ value: `p:${t.id}`, label: `${t.name} (${t.categoryName})` })),
  ];

  function chooseType(next) {
    setType(next);
    setRate(defaultRate(next, doctorId, fees, visitTypes));
  }

  function chooseDoctor(next) {
    setDoctorId(next);
    if (isDirect(type)) setRate(defaultRate(type, next, fees, visitTypes));
  }

  function save(event) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setSaved(null);
    if (!type) return setError("Choose the visit type.");
    if (!doctorId) return setError("Choose the doctor.");
    const payload = {
      requestId,
      directFee: isDirect(type) ? type.slice(2) : "",
      procedureId: isDirect(type) ? "" : Number(type.slice(2)),
      doctorId: Number(doctorId),
      performedDate: at ? at.slice(0, 10) : "",
      performedTime: at ? at.slice(11, 16) : "",
      rate: rate.trim(),
      discountPercent: rights.discount ? percent.trim() : "",
      discountReason: rights.discount ? reason.trim() : "",
    };
    startTransition(async () => {
      try {
        const result = await unwrapAction(enterVisitAction(admission.id, payload));
        notifySaved({ entity: "visit", name: result.serviceNo, isEdit: false });
        setSaved(result);
        setType("");
        setRate("");
        setPercent("");
        setReason("");
        setAt("");
        setRequestId(newRequestId());
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the visit", message);
      }
    });
  }

  return (
    <form onSubmit={save}>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Enter a visit</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="visitType" className="text-xs">Visit type</FieldLabel>
              <SearchableSelect id="visitType" value={type} onValueChange={chooseType} placeholder="Consultation fee or visit type" options={options} />
              {procedure && <FieldDescription className="text-xs">Between {formatRupees(procedure.minAmount)} and {formatRupees(procedure.maxAmount)}.</FieldDescription>}
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="visitDoctor" className="text-xs">Doctor</FieldLabel>
              <Select value={doctorId} onValueChange={chooseDoctor}>
                <SelectTrigger id="visitDoctor" className="w-full">
                  <SelectValue placeholder="Choose the doctor" />
                </SelectTrigger>
                <SelectContent>
                  {doctors.map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="visitAt" className="text-xs">Visit date and time</FieldLabel>
              <Input id="visitAt" type="datetime-local" max={`${today}T23:59`} value={at} onChange={(e) => setAt(e.target.value)} />
              <FieldDescription className="text-xs">Leave empty for now.</FieldDescription>
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="visitRate" className="text-xs">Amount (₹)</FieldLabel>
              <Input id="visitRate" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={rate} disabled={!type} onChange={(e) => setRate(e.target.value)} />
              {isDirect(type) && doctorId && !fees[doctorId]?.[type.slice(2)] && <FieldDescription className="text-xs">No fee is set for this doctor. Type the amount.</FieldDescription>}
            </Field>
            {rights.discount && (
              <Field className="gap-1">
                <FieldLabel htmlFor="visitDisc" className="text-xs">Discount %</FieldLabel>
                <Input id="visitDisc" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" placeholder="0" value={percent} onChange={(e) => setPercent(e.target.value)} />
              </Field>
            )}
            {rights.discount && Number(percent) > 0 && (
              <Field className="gap-1">
                <FieldLabel htmlFor="visitReason" className="text-xs">Reason for the discount</FieldLabel>
                <Input id="visitReason" maxLength={150} autoComplete="off" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            )}
          </div>
          <div className="flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 text-sm">
            {line && Number(line.discountAmount) > 0 && <span className="text-muted-foreground">Discount <span className="tabular-nums text-foreground">{formatRupees(line.discountAmount)}</span></span>}
            <span className="font-semibold">To charge <span className="tabular-nums">{line ? formatRupees(line.netAmount) : "—"}</span></span>
          </div>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          {saved && (
            <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-chart-2/40 bg-chart-2/10 px-3 py-2 text-sm">
              Visit <span className="font-mono font-semibold">{saved.serviceNo}</span> saved: {formatRupees(saved.netAmount)}.
              {rights.print && (
                <Button asChild variant="outline" size="sm">
                  <Link href={servicePaths.slip(saved.id)}>
                    <Printer /> Print slip
                  </Link>
                </Button>
              )}
            </p>
          )}
          <div>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save visit"}</Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
