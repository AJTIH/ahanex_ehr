"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPlus, Percent, Plus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { cancelServiceEntryAction, cancelServiceOrderAction, discountServiceEntryAction, orderServiceAction, performServiceAction } from "../actions/ip-service-actions";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const NONE = "none";

function useSubmit(onDone) {
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const submit = (task, failTitle) =>
    startTransition(async () => {
      setError(null);
      try {
        await task();
        onDone?.();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failTitle, message);
      }
    });
  return { error, setError, pending, submit };
}

function Shell({ title, description, onClose, pending, onSubmit, submitLabel, error, destructive = false, children }) {
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending}>{pending ? "Saving..." : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ServicePicker({ id, value, onChange, procedures, disabled }) {
  return <SearchableSelect id={id} value={value} onValueChange={onChange} disabled={disabled} placeholder="Search the services" options={procedures.map((p) => ({ value: String(p.id), label: `${p.name} (${p.code}) · ${p.groupName}` }))} />;
}

// A doctor's or department's request for a service.
function OrderDialog({ admission, pickers, onClose }) {
  const [procedureId, setProcedureId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [remarks, setRemarks] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "service order", name: admission.ipNo, isEdit: false });
    onClose();
  });
  return (
    <Shell
      title="Order a service"
      description={`${admission.ipNo}. The service desk enters it when it is done.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Order"
      onSubmit={(e) => {
        e.preventDefault();
        if (!procedureId) return setError("Choose the service.");
        submit(() => unwrapAction(orderServiceAction({ admissionId: admission.id, procedureId: Number(procedureId), quantity: quantity.trim(), remarks: remarks.trim() })), "Couldn't order the service");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="ordService" className="text-xs">Service</FieldLabel>
        <ServicePicker id="ordService" value={procedureId} onChange={setProcedureId} procedures={pickers.procedures} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="gap-1">
          <FieldLabel htmlFor="ordQty" className="text-xs">Quantity</FieldLabel>
          <Input id="ordQty" inputMode="numeric" value={quantity} maxLength={2} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field className="gap-1 sm:col-span-2">
          <FieldLabel htmlFor="ordRemarks" className="text-xs">Remarks</FieldLabel>
          <Textarea id="ordRemarks" rows={2} maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
    </Shell>
  );
}

// A performed service: from an order (the service is fixed) or direct.
function EntryDialog({ admission, pickers, order = null, today, onClose }) {
  const [procedureId, setProcedureId] = useState(order ? String(order.procedureId) : "");
  const [quantity, setQuantity] = useState(order ? String(order.quantity) : "1");
  const procedure = pickers.procedures.find((p) => String(p.id) === procedureId) ?? null;
  const [rate, setRate] = useState(order ? order.procedureRate : "");
  const [departmentId, setDepartmentId] = useState(NONE);
  const [doctorId, setDoctorId] = useState(order?.doctorId ? String(order.doctorId) : NONE);
  const [performedBy, setPerformedBy] = useState("");
  const [remarks, setRemarks] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "service", name: admission.ipNo, isEdit: false });
    onClose();
  });

  function choose(value) {
    setProcedureId(value);
    setRate(pickers.procedures.find((p) => String(p.id) === value)?.rate ?? "");
  }

  return (
    <Shell
      title={order ? "Enter the service that was done" : "Enter a service"}
      description={order ? `${admission.ipNo} · from the order of ${order.orderedByName}.` : `${admission.ipNo} · a service entered without an order.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Post to the admission"
      onSubmit={(e) => {
        e.preventDefault();
        if (!procedureId) return setError("Choose the service.");
        submit(
          () => unwrapAction(performServiceAction({ admissionId: admission.id, orderId: order ? order.id : "", procedureId: Number(procedureId), quantity: quantity.trim(), rate: rate.trim(), departmentId: departmentId === NONE ? "" : departmentId, doctorId: doctorId === NONE ? "" : doctorId, performedBy: performedBy.trim(), remarks: remarks.trim(), performedDate: date, performedTime: time })),
          "Couldn't enter the service",
        );
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="entService" className="text-xs">Service</FieldLabel>
        <ServicePicker id="entService" value={procedureId} onChange={choose} procedures={pickers.procedures} disabled={Boolean(order)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="gap-1">
          <FieldLabel htmlFor="entQty" className="text-xs">Quantity</FieldLabel>
          <Input id="entQty" inputMode="numeric" value={quantity} maxLength={2} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="entRate" className="text-xs">Rate (₹)</FieldLabel>
          <Input id="entRate" inputMode="decimal" autoComplete="off" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!procedure} />
          {procedure && (
            <FieldDescription className="text-xs">
              Between {formatRupees(procedure.minAmount)} and {formatRupees(procedure.maxAmount)}.
            </FieldDescription>
          )}
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="entDept" className="text-xs">Performing department</FieldLabel>
          <Select value={departmentId} onValueChange={setDepartmentId}>
            <SelectTrigger id="entDept" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not stated</SelectItem>
              {pickers.departments.map((d) => (
                <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="entDoctor" className="text-xs">Doctor (ordering / performing)</FieldLabel>
          <Select value={doctorId} onValueChange={setDoctorId}>
            <SelectTrigger id="entDoctor" className="w-full">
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
        <Field className="gap-1 sm:col-span-2">
          <FieldLabel htmlFor="entBy" className="text-xs">Performed by</FieldLabel>
          <Input id="entBy" maxLength={120} autoComplete="off" value={performedBy} onChange={(e) => setPerformedBy(e.target.value)} placeholder="The nurse or technician who gave it" />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="entDate" className="text-xs">Date</FieldLabel>
          <Input id="entDate" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          <FieldDescription className="text-xs">Leave the date and time empty for now.</FieldDescription>
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="entTime" className="text-xs">Time</FieldLabel>
          <Input id="entTime" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field className="gap-1 sm:col-span-2">
          <FieldLabel htmlFor="entRemarks" className="text-xs">Remarks</FieldLabel>
          <Textarea id="entRemarks" rows={2} maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
    </Shell>
  );
}

function ReasonDialog({ title, description, submitLabel, destructive, extra = null, onSubmit, onClose }) {
  const [reason, setReason] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={title}
      description={description}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel={submitLabel}
      destructive={destructive}
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setError("Give a reason.");
        submit(() => onSubmit(reason.trim()), title);
      }}
    >
      {extra}
      <Field className="gap-1">
        <FieldLabel htmlFor="svcReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="svcReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}

// The services of one admission: the orders waiting (Enter / Cancel), the services posted with the totals (discount, cancel), "Order a service" and, when
// direct entry is allowed, "Enter a service".   data: ipServiceService.forAdmission()
export function AdmissionServices({ data, initialOrderId = null }) {
  const { admission, orders, entries, totals, rights, pickers, today } = data;
  const [dialog, setDialog] = useState(() => {
    const order = initialOrderId ? orders.find((o) => o.id === initialOrderId && o.status === "ORDERED") : null;
    return order && rights.perform ? { kind: "perform", order } : null;
  });
  const [discountType, setDiscountType] = useState("PERCENT");
  const [discountValue, setDiscountValue] = useState("");
  const open = orders.filter((o) => o.status === "ORDERED");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {rights.order && pickers && (
          <Button type="button" onClick={() => setDialog({ kind: "order" })}>
            <ClipboardPlus /> Order a service
          </Button>
        )}
        {rights.direct && pickers && (
          <Button type="button" variant="outline" onClick={() => setDialog({ kind: "perform", order: null })}>
            <Plus /> Enter a service
          </Button>
        )}
        {rights.perform && !rights.direct && <span className="self-center text-xs text-muted-foreground">Direct entry is switched off: enter services from a doctor&apos;s order.</span>}
      </div>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Orders waiting</CardTitle>
          {open.length > 0 && <Badge variant="secondary">{open.length}</Badge>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead>Ordered</TableHead>
                <TableHead className="w-44" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {open.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    No order is waiting.
                  </TableCell>
                </TableRow>
              )}
              {open.map((o) => (
                <TableRow key={o.id}>
                  <TableCell className="font-medium">
                    {o.procedureName} <span className="font-mono text-xs text-muted-foreground">{o.procedureCode}</span>
                    {o.remarks && <span className="block text-xs font-normal text-muted-foreground">{o.remarks}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{o.quantity}</TableCell>
                  <TableCell className="text-xs">
                    {when(o.orderedAt)}
                    <span className="block text-muted-foreground">{o.doctorName ?? o.orderedByName}</span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {rights.perform && pickers && (
                        <Button type="button" size="sm" onClick={() => setDialog({ kind: "perform", order: o })}>
                          Enter service
                        </Button>
                      )}
                      {rights.cancel && (
                        <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel the order" title="Cancel the order" onClick={() => setDialog({ kind: "cancelOrder", order: o })}>
                          <X />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Services given</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Discount</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">
                    No service entered yet.
                  </TableCell>
                </TableRow>
              )}
              {entries.map((e) => (
                <TableRow key={e.id} className={e.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
                  <TableCell className="text-xs whitespace-nowrap">{when(e.performedAt)}</TableCell>
                  <TableCell>
                    {e.procedureName} <span className="font-mono text-xs text-muted-foreground">{e.groupName}</span>
                    {e.status === "CANCELLED" && <Badge variant="outline" className="ml-1 no-underline">Cancelled</Badge>}
                    <span className="block text-xs text-muted-foreground">
                      {[e.departmentName, e.doctorName, e.performedBy && `by ${e.performedBy}`, e.remarks].filter(Boolean).join(" · ")}
                      {e.discountReason && e.status === "ACTIVE" ? ` · Discount: ${e.discountReason}` : ""}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{e.quantity}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(e.rate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(e.amount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(e.discountAmount) > 0 ? formatRupees(e.discountAmount) : "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(e.netAmount)}</TableCell>
                  <TableCell>
                    {e.status === "ACTIVE" && (
                      <div className="flex justify-end">
                        {rights.discount && (
                          <Button type="button" variant="ghost" size="icon-sm" aria-label="Give a discount" title="Give a discount" onClick={() => setDialog({ kind: "discount", entry: e })}>
                            <Percent />
                          </Button>
                        )}
                        {rights.cancel && (
                          <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel this line" title="Cancel this line" onClick={() => setDialog({ kind: "cancelEntry", entry: e })}>
                            <X />
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            {entries.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={4} className="font-medium">Total (lines that stand)</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(totals.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(totals.discount)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatRupees(totals.net)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </CardContent>
      </Card>

      {dialog?.kind === "order" && <OrderDialog admission={admission} pickers={pickers} onClose={() => setDialog(null)} />}
      {dialog?.kind === "perform" && <EntryDialog key={dialog.order?.id ?? "direct"} admission={admission} pickers={pickers} order={dialog.order} today={today} onClose={() => setDialog(null)} />}
      {dialog?.kind === "cancelOrder" && (
        <ReasonDialog
          title="Cancel this order?"
          description={`${dialog.order.procedureName} × ${dialog.order.quantity}. It stays on the record as cancelled.`}
          submitLabel="Cancel order"
          destructive
          onSubmit={(reason) => unwrapAction(cancelServiceOrderAction(admission.id, dialog.order.id, { reason }))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "cancelEntry" && (
        <ReasonDialog
          title="Cancel this service line?"
          description={`${dialog.entry.procedureName} · ${formatRupees(dialog.entry.netAmount)}. It stays on the record as cancelled${dialog.entry.orderId ? "; the order it fulfilled waits again" : ""}.`}
          submitLabel="Cancel line"
          destructive
          onSubmit={(reason) => unwrapAction(cancelServiceEntryAction(admission.id, dialog.entry.id, { reason }))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "discount" && (
        <ReasonDialog
          title="Give a discount"
          description={`${dialog.entry.procedureName} · ${formatRupees(dialog.entry.amount)}. It replaces an earlier discount on the line.`}
          submitLabel="Save discount"
          extra={
            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1">
                <FieldLabel htmlFor="svcDiscType" className="text-xs">Type</FieldLabel>
                <Select value={discountType} onValueChange={setDiscountType}>
                  <SelectTrigger id="svcDiscType" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PERCENT">Percent</SelectItem>
                    <SelectItem value="AMOUNT">Amount (₹)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="svcDiscValue" className="text-xs">{discountType === "PERCENT" ? "Percent" : "Amount"}</FieldLabel>
                <Input id="svcDiscValue" inputMode="decimal" autoComplete="off" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} />
              </Field>
            </div>
          }
          onSubmit={(reason) => unwrapAction(discountServiceEntryAction(admission.id, dialog.entry.id, { type: discountType, value: discountValue.trim(), reason }))}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
