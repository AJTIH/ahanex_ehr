"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Plus, Printer, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { enterServiceBatchAction } from "../actions/ip-service-actions";
import { paths } from "../constants/service-constants";
import { batchTotals, rowLine } from "../rules/service-batch-rules";

const NONE = "none";

// A fresh one-time id for the grid (the server refuses a second save with the same id, so a double click saves one entry). crypto.randomUUID needs a secure
// page, which an intranet address may not be, so the id is built from getRandomValues.
export function newRequestId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let rowSeq = 0;
export const blankRow = (doctorId) => ({ key: `r${++rowSeq}`, orderId: null, orderLabel: null, procedureId: "", quantity: "1", rate: "", doctorId: doctorId ? String(doctorId) : NONE, when: "", discountPercent: "", discountReason: "" });
export const orderRow = (order, consultantId) => ({ ...blankRow(order.doctorId ?? consultantId), orderId: order.id, orderLabel: `Order #${order.id}`, procedureId: String(order.procedureId), quantity: String(order.quantity), rate: String(order.procedureRate ?? "") });

// What a row comes to, for the live amount only (the server works it out again). A rate that is not money gives nothing.
function preview(row) {
  try {
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(row.rate.trim()) || !/^\d{1,2}$/.test(row.quantity.trim())) return null;
    const percent = /^\d{1,3}(\.\d{1,2})?$/.test(row.discountPercent.trim()) && Number(row.discountPercent) <= 100 && Number(row.discountPercent) > 0 ? row.discountPercent.trim() : null;
    return rowLine({ rate: row.rate.trim(), quantity: Number(row.quantity), discountPercent: percent });
  } catch {
    return null;
  }
}

// The entry's date and time, as the browser's datetime-local value, split for the server.
const split = (value) => (value ? { date: value.slice(0, 10), time: value.slice(11, 16) } : { date: "", time: "" });

// The grid: several services saved together under one Service #. The rows live in the parent (so the waiting orders can add rows to it).
//   admission: { id, ipNo }   pickers: { procedures, doctors }   rights: { discount }   state: { rows, setRows, entryAt, setEntryAt, requestId, setRequestId }
export function ServiceGrid({ admission, pickers, rights, consultantDoctorId, openOrders, direct, state, nowLocal }) {
  const router = useRouter();
  const { rows, setRows, entryAt, setEntryAt, requestId, setRequestId } = state;
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const [pending, startTransition] = useTransition();

  const procedureOf = (row) => pickers.procedures.find((p) => String(p.id) === row.procedureId) ?? null;
  const lines = rows.map(preview).filter(Boolean);
  const totals = batchTotals(lines);
  const waiting = openOrders.filter((o) => !rows.some((r) => r.orderId === o.id));
  const setRow = (key, patch) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function pick(row, value) {
    const p = pickers.procedures.find((x) => String(x.id) === value);
    setRow(row.key, { procedureId: value, rate: p?.rate ?? "" });
  }

  function save(event) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setSaved(null);
    const missing = rows.findIndex((r) => !r.procedureId);
    if (missing >= 0) return setError(`Row ${missing + 1}: Choose the service.`);
    const entry = split(entryAt);
    const payload = {
      requestId,
      entryDate: entry.date,
      entryTime: entry.time,
      rows: rows.map((r) => {
        const own = split(r.when);
        return {
          orderId: r.orderId ?? "",
          procedureId: Number(r.procedureId),
          quantity: r.quantity.trim(),
          rate: r.rate.trim(),
          doctorId: r.doctorId === NONE ? "" : Number(r.doctorId),
          performedDate: own.date,
          performedTime: own.time,
          discountPercent: rights.discount ? r.discountPercent.trim() : "",
          discountReason: rights.discount ? r.discountReason.trim() : "",
        };
      }),
    };
    startTransition(async () => {
      try {
        const result = await unwrapAction(enterServiceBatchAction(admission.id, payload));
        notifySaved({ entity: "service entry", name: result.serviceNo, isEdit: false });
        setSaved(result);
        setRows([]);
        setRequestId(newRequestId());
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the service entry", message);
      }
    });
  }

  const cols = rights.discount
    ? "lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.4fr)_4rem_6.5rem_4.5rem_6.5rem_2rem]"
    : "lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.4fr)_4rem_6.5rem_6.5rem_2rem]";

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Enter services</CardTitle>
          <span className="ml-auto text-xs text-muted-foreground">Service # <span className="font-mono">{saved?.serviceNo ?? "given when saved"}</span></span>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field className="w-60 gap-1">
              <FieldLabel htmlFor="svcEntryAt" className="text-xs">Entry date and time</FieldLabel>
              <Input id="svcEntryAt" type="datetime-local" max={nowLocal} value={entryAt} onChange={(e) => setEntryAt(e.target.value)} />
              <FieldDescription className="text-xs">Leave empty for now. A row can have its own time.</FieldDescription>
            </Field>
            <div className="ml-auto flex flex-wrap gap-2">
              {direct && (
                <Button type="button" variant="outline" size="sm" onClick={() => setRows((cur) => [...cur, blankRow(consultantDoctorId)])}>
                  <Plus /> Add row
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" disabled={waiting.length === 0} onClick={() => setRows((cur) => [...cur, ...waiting.map((o) => orderRow(o, consultantDoctorId))])}>
                <ClipboardList /> Add pending orders{waiting.length > 0 ? ` (${waiting.length})` : ""}
              </Button>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground">No row yet. {direct ? "Add a row, or add the pending orders." : "Add the pending orders: direct entry is switched off."}</p>
          ) : (
            <div className="flex flex-col gap-2">
              <div className={`hidden gap-2 px-1 text-xs font-medium text-muted-foreground lg:grid ${cols}`}>
                <span>Service</span>
                <span>Doctor</span>
                <span>Time (own)</span>
                <span className="text-right">Units</span>
                <span className="text-right">Rate (₹)</span>
                {rights.discount && <span className="text-right">Disc %</span>}
                <span className="text-right">Amount</span>
                <span />
              </div>
              {rows.map((row, i) => {
                const procedure = procedureOf(row);
                const line = preview(row);
                const hasDiscount = rights.discount && Number(row.discountPercent) > 0;
                return (
                  <div key={row.key} className="flex flex-col gap-1.5 rounded-md border p-2 lg:border-0 lg:p-0">
                    <div className={`grid grid-cols-2 gap-2 lg:items-start ${cols}`}>
                      <Field className="col-span-2 gap-1 lg:col-span-1">
                        <FieldLabel htmlFor={`svcRow${row.key}`} className="text-xs lg:sr-only">Service (row {i + 1})</FieldLabel>
                        <SearchableSelect id={`svcRow${row.key}`} value={row.procedureId} onValueChange={(v) => pick(row, v)} disabled={Boolean(row.orderId)} placeholder="Search the services" options={pickers.procedures.map((p) => ({ value: String(p.id), label: `${p.name} (${p.groupName})` }))} />
                        {procedure && <span className="text-xs text-muted-foreground">{procedure.groupName} · between {formatRupees(procedure.minAmount)} and {formatRupees(procedure.maxAmount)}{row.orderLabel ? ` · ${row.orderLabel}` : ""}</span>}
                      </Field>
                      <Field className="gap-1">
                        <FieldLabel htmlFor={`svcDoc${row.key}`} className="text-xs lg:sr-only">Doctor</FieldLabel>
                        <Select value={row.doctorId} onValueChange={(v) => setRow(row.key, { doctorId: v })}>
                          <SelectTrigger id={`svcDoc${row.key}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NONE}>Not stated</SelectItem>
                            {pickers.doctors.map((d) => (
                              <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field className="gap-1">
                        <FieldLabel htmlFor={`svcWhen${row.key}`} className="text-xs lg:sr-only">Own time</FieldLabel>
                        <Input id={`svcWhen${row.key}`} type="datetime-local" max={nowLocal} value={row.when} onChange={(e) => setRow(row.key, { when: e.target.value })} />
                      </Field>
                      <Field className="gap-1">
                        <FieldLabel htmlFor={`svcQty${row.key}`} className="text-xs lg:sr-only">Units</FieldLabel>
                        <Input id={`svcQty${row.key}`} inputMode="numeric" maxLength={2} className="text-right tabular-nums" value={row.quantity} onChange={(e) => setRow(row.key, { quantity: e.target.value.replace(/\D/g, "") })} />
                      </Field>
                      <Field className="gap-1">
                        <FieldLabel htmlFor={`svcRate${row.key}`} className="text-xs lg:sr-only">Rate (₹)</FieldLabel>
                        <Input id={`svcRate${row.key}`} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={row.rate} onChange={(e) => setRow(row.key, { rate: e.target.value })} disabled={!procedure} />
                      </Field>
                      {rights.discount && (
                        <Field className="gap-1">
                          <FieldLabel htmlFor={`svcDisc${row.key}`} className="text-xs lg:sr-only">Disc %</FieldLabel>
                          <Input id={`svcDisc${row.key}`} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={row.discountPercent} onChange={(e) => setRow(row.key, { discountPercent: e.target.value })} placeholder="0" />
                        </Field>
                      )}
                      <div className="flex items-center justify-end gap-1 lg:h-9">
                        <span className="text-sm font-medium tabular-nums">{line ? formatRupees(line.netAmount) : "—"}</span>
                      </div>
                      <Button type="button" variant="ghost" size="icon-sm" className="justify-self-end text-destructive hover:text-destructive" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((cur) => cur.filter((r) => r.key !== row.key))}>
                        <Trash2 />
                      </Button>
                    </div>
                    {hasDiscount && (
                      <Field className="gap-1 lg:pl-1">
                        <FieldLabel htmlFor={`svcReason${row.key}`} className="text-xs">Reason for the discount (row {i + 1})</FieldLabel>
                        <Input id={`svcReason${row.key}`} maxLength={150} autoComplete="off" value={row.discountReason} onChange={(e) => setRow(row.key, { discountReason: e.target.value })} />
                      </Field>
                    )}
                  </div>
                );
              })}
              <div className="ml-auto flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
                <span className="text-muted-foreground">Gross <span className="tabular-nums text-foreground">{formatRupees(totals.gross)}</span></span>
                {Number(totals.discount) > 0 && <span className="text-muted-foreground">Discount <span className="tabular-nums text-foreground">{formatRupees(totals.discount)}</span></span>}
                <span className="font-semibold">Total <span className="tabular-nums">{formatRupees(totals.net)}</span></span>
              </div>
            </div>
          )}

          {error && <FieldError className="text-xs">{error}</FieldError>}
          {saved && (
            <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-chart-2/40 bg-chart-2/10 px-3 py-2 text-sm">
              Service entry <span className="font-mono font-semibold">{saved.serviceNo}</span> saved: {formatRupees(saved.totals.net)}.
              <Button asChild variant="outline" size="sm">
                <Link href={paths.slip(saved.id)}>
                  <Printer /> Print slip
                </Link>
              </Button>
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={pending || rows.length === 0}>{pending ? "Saving..." : "Save services"}</Button>
            <Button type="button" variant="outline" disabled={pending || rows.length === 0} onClick={() => { setRows([]); setError(null); }}>Clear</Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
