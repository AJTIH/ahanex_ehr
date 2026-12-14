"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ReasonDialog } from "@/features/ip-service/components/reason-dialog";
import { newRequestId } from "@/features/ip-service/components/service-grid";
import { cancelSurgeryAction, enterSurgeryAction } from "../actions/surgery-actions";
import { SURGERY_CHARGES } from "../constants/surgery-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const noCharges = () => Object.fromEntries(SURGERY_CHARGES.map((c) => [c.key, ""]));

function DoctorField({ id, label, value, onChange, doctors }) {
  return (
    <Field className="w-52 gap-1">
      <FieldLabel htmlFor={id} className="text-xs">{label}</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {doctors.map((d) => (
            <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function SurgeryForm({ admissionId, masters, doctors, today }) {
  const router = useRouter();
  const [surgeryId, setSurgeryId] = useState("");
  const [surgeonId, setSurgeonId] = useState("");
  const [anaesthetistId, setAnaesthetistId] = useState("");
  const [at, setAt] = useState("");
  const [charges, setCharges] = useState(noCharges);
  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const total = SURGERY_CHARGES.reduce((t, c) => t + Math.round((Number(charges[c.key]) || 0) * 100), 0) / 100;

  function choose(id) {
    setSurgeryId(id);
    const master = masters.find((m) => String(m.id) === id);
    setCharges(Object.fromEntries(SURGERY_CHARGES.map((c) => [c.key, master?.[c.key] ?? ""])));
  }

  function save(event) {
    event.preventDefault();
    if (pending) return;
    if (!surgeryId) return setError("Choose the surgery.");
    if (!surgeonId) return setError("Choose the surgeon.");
    setError(null);
    const payload = { requestId, surgeryId, surgeonId, anaesthetistId, performedDate: at.slice(0, 10), performedTime: at.slice(11, 16), ...charges };
    startTransition(async () => {
      try {
        const result = await unwrapAction(enterSurgeryAction(admissionId, payload));
        notifySaved({ entity: "surgery", name: result.serviceNo, isEdit: false });
        setSurgeryId("");
        setCharges(noCharges());
        setAt("");
        setRequestId(newRequestId());
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the surgery", message);
      }
    });
  }

  return (
    <form onSubmit={save}>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Enter surgery</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {masters.length === 0 && <p className="text-sm text-muted-foreground">No surgery is set up yet. Add one under Settings → IP settings → Surgery master.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <Field className="min-w-56 flex-1 gap-1">
              <FieldLabel htmlFor="surgery" className="text-xs">Surgery</FieldLabel>
              <SearchableSelect id="surgery" value={surgeryId} onValueChange={choose} placeholder="Search the surgeries" options={masters.map((m) => ({ value: String(m.id), label: `${m.name} (${m.code})` }))} />
            </Field>
            <Field className="w-56 gap-1">
              <FieldLabel htmlFor="surgeryAt" className="text-xs">Surgery date and time</FieldLabel>
              <Input id="surgeryAt" type="datetime-local" max={`${today}T23:59`} value={at} onChange={(e) => setAt(e.target.value)} />
            </Field>
            <DoctorField id="surgeon" label="Surgeon" value={surgeonId} onChange={setSurgeonId} doctors={doctors} />
            <DoctorField id="anaesthetist" label="Anaesthetist" value={anaesthetistId} onChange={setAnaesthetistId} doctors={doctors} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {SURGERY_CHARGES.map((c) => (
              <Field key={c.key} className="w-36 gap-1">
                <FieldLabel htmlFor={c.key} className="text-xs">{c.label} (₹)</FieldLabel>
                <Input id={c.key} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" placeholder="0" disabled={!surgeryId} value={charges[c.key]} onChange={(e) => setCharges((x) => ({ ...x, [c.key]: e.target.value }))} />
              </Field>
            ))}
            <p className="ml-auto text-sm font-semibold tabular-nums">Total {formatRupees(total)}</p>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save surgery"}</Button>
          </div>
          {error && <FieldError className="text-xs">{error}</FieldError>}
        </CardContent>
      </Card>
    </form>
  );
}

// The surgeries of an admission with their four charges and the total on top; "Add surgery" opens the form.   data: ipServiceService.surgeries()
export function AdmissionSurgeries({ data }) {
  const { admission, surgeries, total, rights, masters, doctors, today } = data;
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  return (
    <div className="flex flex-col gap-3">
      {rights.add && adding && <SurgeryForm admissionId={admission.id} masters={masters} doctors={doctors} today={today} />}
      <Card size="sm">
        <CardHeader className="flex flex-wrap items-center gap-3 border-b">
          <CardTitle>Surgeries</CardTitle>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <p className="flex items-baseline gap-2">
              <span className="text-xs text-muted-foreground">Total amount</span>
              <span className="text-lg font-semibold text-primary tabular-nums">{formatRupees(total)}</span>
            </p>
            {rights.add && (
              <Button type="button" size="sm" variant={adding ? "outline" : "default"} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
                {adding ? <X /> : <Plus />} {adding ? "Close entry" : "Add surgery"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Surgery</TableHead>
                {SURGERY_CHARGES.map((c) => (
                  <TableHead key={c.key} className="text-right max-md:hidden">{c.label}</TableHead>
                ))}
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {surgeries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">No surgery entered yet.</TableCell>
                </TableRow>
              )}
              {surgeries.map((s) => (
                <TableRow key={s.id} className={s.cancelled ? "text-muted-foreground" : undefined}>
                  <TableCell className="text-xs whitespace-nowrap">{when(s.performedAt)}</TableCell>
                  <TableCell>
                    {s.name}
                    {s.cancelled && <Badge variant="outline" className="ml-2">Cancelled</Badge>}
                    <span className="block text-xs text-muted-foreground">
                      {[s.serviceNo, s.surgeonName && `Surgeon ${s.surgeonName}`, s.anaesthetistName && `Anaesthetist ${s.anaesthetistName}`].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  {SURGERY_CHARGES.map((c) => (
                    <TableCell key={c.key} className="text-right tabular-nums max-md:hidden">{s.charges[c.key] ? formatRupees(s.charges[c.key]) : "—"}</TableCell>
                  ))}
                  <TableCell className={`text-right font-medium tabular-nums ${s.cancelled ? "line-through" : ""}`}>{formatRupees(s.total)}</TableCell>
                  <TableCell>
                    {rights.cancel && !s.cancelled && (
                      <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel surgery" title="Cancel surgery" onClick={() => setCancelling(s)}>
                        <X />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {cancelling && (
        <ReasonDialog
          title="Cancel this surgery?"
          description={`${cancelling.name} · ${formatRupees(cancelling.total)}. All its charges are cancelled together and stay on the record.`}
          submitLabel="Cancel surgery"
          destructive
          onSubmit={(reason) => unwrapAction(cancelSurgeryAction(admission.id, cancelling.id, { reason }))}
          onClose={() => setCancelling(null)}
        />
      )}
    </div>
  );
}
