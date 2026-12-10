"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPlus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { cancelServiceEntryAction, cancelServiceOrderAction, discountServiceEntryAction, orderServiceAction } from "../actions/ip-service-actions";
import { PreviousEntries } from "./previous-entries";
import { ServiceGrid, newRequestId, orderRow } from "./service-grid";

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

// A reason (at least 3 characters) for a cancellation or a discount; `extra` holds the other fields of the dialog.
function ReasonDialog({ title, description, submitLabel, destructive = false, extra = null, onSubmit, onClose }) {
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

// The services of one admission: the grid that saves several services under one Service #, the orders waiting (add them to the grid, or cancel them), and the
// services given (by numbered entry, with the discount, cancel and slip actions).   data: ipServiceService.forAdmission()
export function AdmissionServices({ data, initialOrderId = null }) {
  const { admission, orders, batches, earlierLines, totals, rights, pickers, today, consultantDoctorId } = data;
  const open = orders.filter((o) => o.status === "ORDERED");
  const canGrid = rights.perform && Boolean(pickers);
  const [dialog, setDialog] = useState(null);
  const [discountType, setDiscountType] = useState("PERCENT");
  const [discountValue, setDiscountValue] = useState("");
  // The grid's rows live here so the waiting orders below can add rows to it. ?order= opens the grid with that order in it.
  const [rows, setRows] = useState(() => {
    const order = initialOrderId ? open.find((o) => o.id === initialOrderId) : null;
    return order && canGrid ? [orderRow(order, consultantDoctorId)] : [];
  });
  const [entryAt, setEntryAt] = useState("");
  const [requestId, setRequestId] = useState(newRequestId);
  const addOrder = (order) => setRows((cur) => (cur.some((r) => r.orderId === order.id) ? cur : [...cur, orderRow(order, consultantDoctorId)]));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {rights.order && pickers && (
          <Button type="button" onClick={() => setDialog({ kind: "order" })}>
            <ClipboardPlus /> Order a service
          </Button>
        )}
        {rights.perform && !rights.direct && <span className="self-center text-xs text-muted-foreground">Direct entry is switched off: enter services from a doctor&apos;s order.</span>}
      </div>

      {canGrid && <ServiceGrid admission={admission} pickers={pickers} rights={rights} consultantDoctorId={consultantDoctorId} openOrders={open} direct={rights.direct} nowLocal={`${today}T23:59`} state={{ rows, setRows, entryAt, setEntryAt, requestId, setRequestId }} />}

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
                      {canGrid && (
                        <Button type="button" size="sm" disabled={rows.some((r) => r.orderId === o.id)} onClick={() => addOrder(o)}>
                          {rows.some((r) => r.orderId === o.id) ? "In the grid" : "Add to grid"}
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

      <PreviousEntries batches={batches} earlierLines={earlierLines} totals={totals} rights={rights} onDiscount={(entry) => setDialog({ kind: "discount", entry })} onCancelLine={(entry) => setDialog({ kind: "cancelEntry", entry })} />

      {dialog?.kind === "order" && <OrderDialog admission={admission} pickers={pickers} onClose={() => setDialog(null)} />}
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
