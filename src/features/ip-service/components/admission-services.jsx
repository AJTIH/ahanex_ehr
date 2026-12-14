"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { cancelServiceEntryAction, discountServiceEntryAction } from "../actions/ip-service-actions";
import { PreviousEntries } from "./previous-entries";
import { ReasonDialog } from "./reason-dialog";
import { ServiceGrid, newRequestId } from "./service-grid";

// The services of one admission: the grid that saves the services done under one Service #, and the services given (by numbered entry, with the discount,
// cancel and slip actions) unless showGiven is off.   data: ipServiceService.forAdmission()
// givenFirst: the services given and their total show first, and the entry grid opens from "Add service".
export function AdmissionServices({ data, showGiven = true, lead = null, givenFirst = false }) {
  const { admission, batches, earlierLines, totals, rights, pickers, today, consultantDoctorId } = data;
  const [dialog, setDialog] = useState(null);
  const [discountType, setDiscountType] = useState("PERCENT");
  const [discountValue, setDiscountValue] = useState("");
  const [rows, setRows] = useState([]);
  const [entryAt, setEntryAt] = useState("");
  const [requestId, setRequestId] = useState(newRequestId);
  const [adding, setAdding] = useState(false);
  const canEnter = Boolean(rights.perform && pickers);

  return (
    <div className="flex flex-col gap-3">
      {canEnter && (!givenFirst || adding) && <ServiceGrid lead={lead} admission={admission} pickers={pickers} rights={givenFirst ? { ...rights, print: false } : rights} consultantDoctorId={consultantDoctorId} nowLocal={`${today}T23:59`} state={{ rows, setRows, entryAt, setEntryAt, requestId, setRequestId }} />}

      {showGiven && <PreviousEntries batches={batches} earlierLines={earlierLines} totals={totals} rights={givenFirst ? { ...rights, print: false } : rights} onDiscount={(entry) => setDialog({ kind: "discount", entry })} onCancelLine={(entry) => setDialog({ kind: "cancelEntry", entry })} totalOnTop={givenFirst} action={givenFirst && canEnter ? (
        <Button type="button" size="sm" variant={adding ? "outline" : "default"} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
          {adding ? <X /> : <Plus />} {adding ? "Close entry" : "Add service"}
        </Button>
      ) : null} />}

      {dialog?.kind === "cancelEntry" && (
        <ReasonDialog
          title="Cancel this service line?"
          description={`${dialog.entry.procedureName} · ${formatRupees(dialog.entry.netAmount)}. It stays on the record as cancelled.`}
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
