"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Printer, Trash2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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

// An instant as the clinic-clock value a datetime-local input takes.
export function localInput(iso) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// The standing lines of an entry as grid rows, to edit it. The grid takes a discount as a percentage, so a discount given as an amount is turned into one;
// the row says so when the percentage does not come to exactly the same amount.
export function editRows(batch) {
  const entryAt = localInput(batch.entryAt);
  return batch.lines
    .filter((l) => l.status === "ACTIVE")
    .map((l) => {
      const percent = Number(l.discountAmount) > 0 ? String(Math.round((Number(l.discountAmount) / Number(l.amount)) * 10000) / 100) : "";
      const performed = localInput(l.performedAt);
      const row = { ...blankRow(l.doctorId), orderId: l.orderId, orderLabel: l.orderId ? `Order #${l.orderId}` : null, procedureId: String(l.procedureId), departmentId: l.departmentId, quantity: String(l.quantity), rate: l.rate, when: performed === entryAt ? "" : performed, discountPercent: percent, discountReason: l.discountReason ?? "" };
      const again = percent ? preview(row) : null;
      return { ...row, discountWas: again && Number(again.discountAmount) !== Number(l.discountAmount) ? l.discountAmount : null };
    });
}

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

// Several services done, saved together under one Service #. A service is filled in above (choosing it fills its rate) and added to the table below, where each
// line can be edited or removed. The added lines live in the parent.
//   admission: { id, ipNo }   pickers: { procedures, doctors }   rights: { discount }   state: { rows, setRows, entryAt, setEntryAt, requestId, setRequestId }
export function ServiceGrid({ admission, pickers, rights, consultantDoctorId, state, nowLocal, editBatch = null, onEdited, lead = null }) {
  const router = useRouter();
  const { rows, setRows, entryAt, setEntryAt, requestId, setRequestId } = state;
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const [changeReason, setChangeReason] = useState("");
  // The service being filled in; editingKey is the table line it will replace.
  const [draft, setDraft] = useState(() => blankRow(consultantDoctorId));
  const [editingKey, setEditingKey] = useState(null);
  const [pending, startTransition] = useTransition();

  const procedureOf = (row) => pickers.procedures.find((p) => String(p.id) === row.procedureId) ?? null;
  const lines = rows.map(preview).filter(Boolean);
  const totals = batchTotals(lines);
  const change = (patch) => setDraft((cur) => ({ ...cur, ...patch }));
  const procedure = procedureOf(draft);
  const draftLine = preview(draft);

  function pick(value) {
    const p = pickers.procedures.find((x) => String(x.id) === value);
    change({ procedureId: value, rate: p?.rate ?? "" });
  }

  function reset() {
    setDraft(blankRow(consultantDoctorId));
    setEditingKey(null);
    setError(null);
  }

  function add() {
    setSaved(null);
    if (!draft.procedureId) return setError("Choose the service.");
    if (!(Number(draft.quantity) > 0)) return setError("Enter the quantity.");
    if (!draftLine) return setError("Enter a valid amount.");
    setRows((cur) => (editingKey ? cur.map((r) => (r.key === editingKey ? { ...draft, discountWas: null } : r)) : [...cur, draft]));
    reset();
  }

  function edit(row) {
    setDraft(row);
    setEditingKey(row.key);
    setError(null);
  }

  function remove(key) {
    setRows((cur) => cur.filter((r) => r.key !== key));
    if (key === editingKey) reset();
  }

  // Enter in one of the boxes adds the line, it does not save the whole entry.
  const addOnEnter = (event) => {
    if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
    event.preventDefault();
    add();
  };

  function save(event) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setSaved(null);
    if (editingKey || draft.procedureId) return setError(editingKey ? "Update or cancel the line being edited first." : "Add the chosen service to the table first.");
    if (editBatch && changeReason.trim().length < 3) return setError("Give the reason for the change.");
    const entry = split(entryAt);
    const payload = {
      requestId,
      replace: editBatch ? { batchId: editBatch.id, reason: changeReason.trim() } : undefined,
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
          departmentId: r.departmentId ?? "",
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
        notifySaved({ entity: "service entry", name: result.serviceNo, isEdit: Boolean(editBatch) });
        if (editBatch) {
          router.refresh();
          return onEdited();
        }
        setSaved(result);
        setRows([]);
        reset();
        setRequestId(newRequestId());
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the service entry", message);
      }
    });
  }

  const hasDiscount = rights.discount && Number(draft.discountPercent) > 0;

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <Card size="sm" className="pt-2">
        <CardHeader className="flex items-center justify-between border-b [.border-b]:pb-2">
          <CardTitle>Enter services</CardTitle>
          {lead && (
            <Button asChild variant="ghost" size="icon-xs">
              <Link href="/ip/services" aria-label="Close" title="Close">
                <X />
              </Link>
            </Button>
          )}
        </CardHeader>
        <CardContent className="@container flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            {lead}
            <Field className="w-60 gap-1">
              <FieldLabel htmlFor="svcEntryAt" className="text-xs">Entry date and time</FieldLabel>
              <Input id="svcEntryAt" type="datetime-local" max={nowLocal} value={entryAt} onChange={(e) => setEntryAt(e.target.value)} />
            </Field>
          </div>

          <div className="flex flex-col gap-2" onKeyDown={addOnEnter}>
            <div className="flex flex-wrap items-end gap-2">
              <Field className="min-w-48 flex-1 gap-1">
                <FieldLabel htmlFor="svcService" className="text-xs">Service</FieldLabel>
                <SearchableSelect id="svcService" value={draft.procedureId} onValueChange={pick} disabled={Boolean(draft.orderId)} placeholder="Search the services" options={pickers.procedures.map((p) => ({ value: String(p.id), label: `${p.name} (${p.groupName})` }))} />
              </Field>
              <Field className="w-44 gap-1">
                <FieldLabel htmlFor="svcDoctor" className="text-xs">Doctor</FieldLabel>
                <Select value={draft.doctorId} onValueChange={(v) => change({ doctorId: v })}>
                  <SelectTrigger id="svcDoctor" className="w-full">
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
              <Field className="w-16 gap-1">
                <FieldLabel htmlFor="svcQty" className="text-xs">Qty</FieldLabel>
                <Input id="svcQty" inputMode="numeric" maxLength={2} className="text-right tabular-nums" value={draft.quantity} onChange={(e) => change({ quantity: e.target.value.replace(/\D/g, "") })} />
              </Field>
              <Field className="w-28 gap-1">
                <FieldLabel htmlFor="svcRate" className="text-xs">Amount (₹)</FieldLabel>
                <Input id="svcRate" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={draft.rate} onChange={(e) => change({ rate: e.target.value })} disabled={!procedure} />
              </Field>
              {rights.discount && (
                <Field className="w-16 gap-1">
                  <FieldLabel htmlFor="svcDisc" className="text-xs">Disc %</FieldLabel>
                  <Input id="svcDisc" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={draft.discountPercent} onChange={(e) => change({ discountPercent: e.target.value })} placeholder="0" />
                </Field>
              )}
              <Button type="button" onClick={add}>
                {editingKey ? <Pencil /> : <Plus />} {editingKey ? "Update" : "Add"}
              </Button>
              {editingKey && <Button type="button" variant="outline" onClick={reset}>Cancel edit</Button>}
            </div>
            {hasDiscount && (
              <Field className="max-w-lg gap-1">
                <FieldLabel htmlFor="svcDiscReason" className="text-xs">Reason for the discount</FieldLabel>
                <Input id="svcDiscReason" maxLength={150} autoComplete="off" value={draft.discountReason} onChange={(e) => change({ discountReason: e.target.value })} />
              </Field>
            )}
            {procedure && (
              <p className="text-xs text-muted-foreground">
                {procedure.groupName} · between {formatRupees(procedure.minAmount)} and {formatRupees(procedure.maxAmount)} · Line total <span className="font-medium tabular-nums text-foreground">{draftLine ? formatRupees(draftLine.netAmount) : "—"}</span>
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Added services</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Amount (₹)</TableHead>
                {rights.discount && <TableHead className="text-right">Disc %</TableHead>}
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={rights.discount ? 7 : 6} className="py-6 text-center text-muted-foreground">No service added yet.</TableCell>
                </TableRow>
              )}
              {rows.map((row, i) => {
                const line = preview(row);
                const doctor = pickers.doctors.find((d) => String(d.id) === row.doctorId);
                const details = [doctor?.name, row.discountPercent && row.discountReason].filter(Boolean).join(" · ");
                return (
                  <TableRow key={row.key} data-state={row.key === editingKey ? "selected" : undefined}>
                    <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                    <TableCell className="whitespace-normal font-medium">
                      {procedureOf(row)?.name ?? "—"}
                      {details && <span className="block text-xs font-normal text-muted-foreground">{details}</span>}
                      {row.discountWas && <span className="block text-xs font-normal text-destructive">The discount was {formatRupees(row.discountWas)}; as a percentage it comes to a slightly different amount. Check it.</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.quantity}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupees(row.rate)}</TableCell>
                    {rights.discount && <TableCell className="text-right tabular-nums">{row.discountPercent || "—"}</TableCell>}
                    <TableCell className="text-right font-medium tabular-nums">{line ? formatRupees(line.netAmount) : "—"}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit line ${i + 1}`} title="Edit" onClick={() => edit(row)}>
                          <Pencil />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Delete line ${i + 1}`} title="Delete" onClick={() => remove(row.key)}>
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {rows.length > 0 && (
            <div className="ml-auto flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
              <span className="text-muted-foreground">Gross <span className="tabular-nums text-foreground">{formatRupees(totals.gross)}</span></span>
              {Number(totals.discount) > 0 && <span className="text-muted-foreground">Discount <span className="tabular-nums text-foreground">{formatRupees(totals.discount)}</span></span>}
              <span className="font-semibold">Total <span className="tabular-nums">{formatRupees(totals.net)}</span></span>
            </div>
          )}

          {editBatch && (
            <Field className="max-w-lg gap-1">
              <FieldLabel htmlFor="svcChange" className="text-xs">Reason for the change</FieldLabel>
              <Input id="svcChange" maxLength={250} autoComplete="off" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} />
              <FieldDescription className="text-xs">Saving cancels {editBatch.serviceNo} and records these lines under a new Service #.</FieldDescription>
            </Field>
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
            <Button type="submit" disabled={pending || rows.length === 0}>{pending ? "Saving..." : editBatch ? "Save changes" : "Save services"}</Button>
            <Button type="button" variant="outline" disabled={pending || rows.length === 0} onClick={() => { setRows([]); reset(); }}>Clear</Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
