"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Calculator, Pencil, Percent, Plus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved, notifyWarning } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { addAddonAction, cancelChargeAction, discountChargeAction, editRentRateAction, generateRentAction, stopAddonAction } from "../actions/room-rent-actions";
import { ADDONS, LABELS, POLICY_LABELS } from "../constants/room-rent-constants";
import { RentDetails } from "./rent-details";

const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : null);

function ReasonDialog({ title, description, submitLabel, destructive = false, extra = null, onSubmit, onClose }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  function submit(event) {
    event.preventDefault();
    if (reason.trim().length < 3) return setError("Give a reason.");
    setError(null);
    startTransition(async () => {
      try {
        await onSubmit(reason.trim());
        onClose();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(title, message);
      }
    });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {extra}
          <Field className="gap-1">
            <FieldLabel htmlFor="rentReason" className="text-xs">Reason</FieldLabel>
            <Textarea id="rentReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
            {error && <FieldError className="text-xs">{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending}>{pending ? "Saving..." : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The room rent of one admission: the policy it runs under, the lines (a day, a 24-hour block, a cut-off day or a part of a day each), the totals, "Work out
// room rent" for what is not charged yet, and the add-ons (extra bed, attendant bed, isolation).   data: roomRentService.forAdmission()
// calculateOnTop puts the total and "Calculate rent" above everything and leaves the add-ons read-only (the Admission list patient page).
export function AdmissionRent({ data, calculateOnTop = false }) {
  const router = useRouter();
  const { admission, charges, details, addons, basis, totals, rights, today } = data;
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState(null); // { kind: "cancel" | "discount", charge }
  const [discountType, setDiscountType] = useState("PERCENT");
  const [discountValue, setDiscountValue] = useState("");
  const [newRate, setNewRate] = useState("");
  const [addonCode, setAddonCode] = useState("EXTRA_BED");
  const [addonFrom, setAddonFrom] = useState(today);

  const run = (task, onDone) =>
    startTransition(async () => {
      try {
        await task();
        onDone?.();
        router.refresh();
      } catch (error) {
        notifyError("Couldn't save", error?.message);
      }
    });

  function generate() {
    run(async () => {
      const r = await unwrapAction(generateRentAction(admission.id));
      if (r.missing.length) notifyWarning("Some periods have no rate", `${r.missing.length} period${r.missing.length === 1 ? "" : "s"} could not be charged: no rate is set for ${[...new Set(r.missing.map((m) => m.item))].join(", ")} on ${[...new Set(r.missing.map((m) => dmy(m.date)))].slice(0, 3).join(", ")}. Set the rate under Room tariff.`);
      notifySaved({ entity: "room rent", name: `${r.added} line${r.added === 1 ? "" : "s"} added`, isEdit: false });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {calculateOnTop && (
        <Card size="sm">
          <CardContent className="flex flex-wrap items-center gap-3">
            <p className="flex items-baseline gap-2">
              <span className="text-xs text-muted-foreground">Total amount</span>
              <span className="text-lg font-semibold text-primary tabular-nums">{formatRupees(totals.net)}</span>
            </p>
            {rights.generate && (
              <Button type="button" size="sm" className="ml-auto" disabled={pending} onClick={generate}>
                <Calculator /> {pending ? "Calculating..." : "Calculate rent"}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
      <RentDetails details={details} />
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Room rent</CardTitle>
          <span className="text-xs text-muted-foreground">{basis ? `Counted as: ${POLICY_LABELS[basis.policy]}${basis.policy === "CUTOFF" ? ` (${basis.cutoffTime})` : ""}` : "Not charged yet"}</span>
          {rights.generate && !calculateOnTop && (
            <Button type="button" size="sm" className="ml-auto" disabled={pending} onClick={generate}>
              <Calculator /> {pending ? "Working out..." : "Work out room rent"}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Charge</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right max-md:hidden">Part</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Discount</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {charges.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    No room rent charged yet. Give the patient a bed, set the rate under Room tariff, then work it out.
                  </TableCell>
                </TableRow>
              )}
              {charges.map((c) => (
                <TableRow key={c.id} className={c.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
                  <TableCell>{dmy(c.chargeDate)}</TableCell>
                  <TableCell>
                    {c.description}
                    {c.status === "CANCELLED" && <Badge variant="outline" className="ml-1 no-underline">Cancelled</Badge>}
                    {c.discountReason && c.status === "ACTIVE" && <span className="block text-xs text-muted-foreground">Discount: {c.discountReason}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(c.rate)}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{c.fraction === 1 ? "full day" : `${(c.fraction * 24).toFixed(1)} h`}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(c.amount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(c.discountAmount) > 0 ? formatRupees(c.discountAmount) : "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(c.netAmount)}</TableCell>
                  <TableCell>
                    {c.status === "ACTIVE" && (
                      <div className="flex justify-end">
                        {rights.editRate && (
                          <Button type="button" variant="ghost" size="icon-sm" aria-label="Edit the rate" title="Edit the rate" onClick={() => { setNewRate(c.rate); setDialog({ kind: "rate", charge: c }); }}>
                            <Pencil />
                          </Button>
                        )}
                        {rights.discount && (
                          <Button type="button" variant="ghost" size="icon-sm" aria-label="Give a discount" title="Give a discount" onClick={() => setDialog({ kind: "discount", charge: c })}>
                            <Percent />
                          </Button>
                        )}
                        {rights.cancel && (
                          <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel this line" title="Cancel this line" onClick={() => setDialog({ kind: "cancel", charge: c })}>
                            <X />
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            {charges.length > 0 && (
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

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Extra bed, attendant bed, isolation</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {addons.length === 0 && <p className="text-sm text-muted-foreground">None added.</p>}
          {addons.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{LABELS.addon[a.code]}</span>
              <span className="text-muted-foreground">from {dmy(a.fromDate)}{a.toDate ? ` to ${dmy(a.toDate)}` : " (still on)"}</span>
              {!a.toDate && rights.generate && !calculateOnTop && (
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => run(() => unwrapAction(stopAddonAction(admission.id, a.id)))}>
                  Stop today
                </Button>
              )}
            </div>
          ))}
          {rights.generate && !calculateOnTop && (
            <div className="flex flex-wrap items-end gap-2">
              <Field className="gap-1">
                <FieldLabel htmlFor="addonCode" className="text-xs">Add</FieldLabel>
                <Select value={addonCode} onValueChange={setAddonCode}>
                  <SelectTrigger id="addonCode" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADDONS.map((a) => (
                      <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="addonFrom" className="text-xs">From</FieldLabel>
                <Input id="addonFrom" type="date" max={today} value={addonFrom} onChange={(e) => setAddonFrom(e.target.value)} className="w-40" />
              </Field>
              <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => unwrapAction(addAddonAction({ admissionId: admission.id, code: addonCode, fromDate: addonFrom })), () => notifySaved({ entity: "add-on", name: LABELS.addon[addonCode], isEdit: false }))}>
                <Plus /> Add
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {dialog?.kind === "cancel" && (
        <ReasonDialog
          title="Cancel this room rent line?"
          description={`${dmy(dialog.charge.chargeDate)} · ${dialog.charge.description} · ${formatRupees(dialog.charge.netAmount)}. The line stays on the record as cancelled and that period is not charged again.`}
          submitLabel="Cancel line"
          destructive
          onSubmit={async (reason) => {
            await unwrapAction(cancelChargeAction(admission.id, dialog.charge.id, { reason }));
            router.refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "rate" && (
        <ReasonDialog
          title="Edit the rate"
          description={`${dmy(dialog.charge.chargeDate)} · ${dialog.charge.description} · now ${formatRupees(dialog.charge.rate)} a day. The old line stays on the record as cancelled and a line with the new rate replaces it.`}
          submitLabel="Update rate"
          extra={
            <Field className="gap-1">
              <FieldLabel htmlFor="rentRate" className="text-xs">Rate a day (₹)</FieldLabel>
              <Input id="rentRate" inputMode="decimal" autoComplete="off" value={newRate} onChange={(e) => setNewRate(e.target.value)} />
            </Field>
          }
          onSubmit={async (reason) => {
            await unwrapAction(editRentRateAction(admission.id, dialog.charge.id, { rate: newRate.trim(), reason }));
            router.refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "discount" && (
        <ReasonDialog
          title="Give a discount"
          description={`${dmy(dialog.charge.chargeDate)} · ${dialog.charge.description} · ${formatRupees(dialog.charge.amount)}. It replaces an earlier discount on the line.`}
          submitLabel="Save discount"
          extra={
            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1">
                <FieldLabel htmlFor="discType" className="text-xs">Type</FieldLabel>
                <Select value={discountType} onValueChange={setDiscountType}>
                  <SelectTrigger id="discType" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PERCENT">Percent</SelectItem>
                    <SelectItem value="AMOUNT">Amount (₹)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="discValue" className="text-xs">{discountType === "PERCENT" ? "Percent" : "Amount"}</FieldLabel>
                <Input id="discValue" inputMode="decimal" autoComplete="off" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} />
              </Field>
            </div>
          }
          onSubmit={async (reason) => {
            await unwrapAction(discountChargeAction(admission.id, dialog.charge.id, { type: discountType, value: discountValue.trim(), reason }));
            router.refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
