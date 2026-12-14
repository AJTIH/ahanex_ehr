"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PackageMinus, Plus, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { issueMedicineAction } from "../actions/ip-medicine-actions";
import { ReturnDialog } from "./medicine-dialogs";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const paise = (v) => Math.round(Number(v) * 100);

function Amount({ label, value, strong = false }) {
  return (
    <p className="flex items-baseline gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={strong ? "text-lg font-semibold text-primary tabular-nums" : "font-medium tabular-nums"}>{formatRupees(value)}</span>
    </p>
  );
}

// The medicine lines of the pharmacy bill, billed or returned. `action` draws the last cell of a line.
function MedicineRows({ rows, at, by, empty, action = null }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>Medicine</TableHead>
          <TableHead className="text-right">Qty</TableHead>
          <TableHead className="text-right max-md:hidden">Rate</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          {action && <TableHead className="w-12" />}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={action ? 6 : 5} className="py-6 text-center text-muted-foreground">{empty}</TableCell>
          </TableRow>
        )}
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell className="text-xs whitespace-nowrap">{when(r[at])}</TableCell>
            <TableCell>
              {r.itemName}
              <span className="block text-xs text-muted-foreground">{[`batch ${r.batchNo}`, r[by], r.reason ?? r.remarks].filter(Boolean).join(" · ")}</span>
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.quantity}</TableCell>
            <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(r.rate)}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{formatRupees((r.quantity * paise(r.rate)) / 100)}</TableCell>
            {action && <TableCell>{action(r)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// Choose the medicine and the quantity: it is taken from the stock (earliest expiry first) and billed at once.
function AddMedicine({ admission, items }) {
  const router = useRouter();
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function save(event) {
    event.preventDefault();
    if (pending) return;
    if (!itemId) return setError("Choose the medicine.");
    if (!Number(quantity)) return setError("Enter the quantity.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(issueMedicineAction({ admissionId: admission.id, orderId: "", itemId: Number(itemId), quantity, remarks: remarks.trim() }));
        notifySaved({ entity: "pharmacy bill", name: admission.ipNo, isEdit: false });
        setItemId("");
        setQuantity("");
        setRemarks("");
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't bill the medicine", message);
      }
    });
  }

  return (
    <form onSubmit={save}>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Bill a medicine</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field className="min-w-56 flex-1 gap-1">
              <FieldLabel htmlFor="medItem" className="text-xs">Medicine</FieldLabel>
              <SearchableSelect id="medItem" value={itemId} onValueChange={setItemId} placeholder="Search the medicines" options={items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))} />
            </Field>
            <Field className="w-28 gap-1">
              <FieldLabel htmlFor="medQty" className="text-xs">Quantity</FieldLabel>
              <Input id="medQty" inputMode="numeric" maxLength={6} value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field className="min-w-48 flex-1 gap-1">
              <FieldLabel htmlFor="medRemarks" className="text-xs">Remarks (optional)</FieldLabel>
              <Input id="medRemarks" maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </Field>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save bill"}</Button>
          </div>
          {error && <FieldError className="text-xs">{error}</FieldError>}
        </CardContent>
      </Card>
    </form>
  );
}

// The pharmacy's bills to the admission, the returns separately, and what is left to charge.   data: ipMedicineService.pharmacyBill()
export function PharmacyBills({ data }) {
  const { admission, rights, items, issues, returns, totals } = data;
  const [adding, setAdding] = useState(false);
  const [returning, setReturning] = useState(null);
  const takeBack = rights.returnIssue
    ? (issue) =>
        issue.quantity - issue.returnedQty > 0 && (
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Return ${issue.itemName}`} title="Return" onClick={() => setReturning(issue)}>
            <PackageMinus />
          </Button>
        )
    : null;
  return (
    <div className="flex flex-col gap-3">
      {rights.add && adding && <AddMedicine admission={admission} items={items} />}
      <Card size="sm">
        <CardHeader className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b">
          <CardTitle>Pharmacy bills</CardTitle>
          <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-1">
            <Amount label="Total amount" value={totals.billed} />
            <Amount label="Return amount" value={totals.returned} />
            <Amount label="Net amount" value={totals.net} strong />
            {rights.add && (
              <Button type="button" size="sm" variant={adding ? "outline" : "default"} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
                {adding ? <X /> : <Plus />} {adding ? "Close entry" : "Add medicine"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <MedicineRows rows={issues} at="issuedAt" by="issuedByName" empty="No pharmacy bill yet." action={takeBack} />
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader className="flex flex-wrap items-center gap-3 border-b">
          <CardTitle>Return bills</CardTitle>
          <div className="ml-auto">
            <Amount label="Return amount" value={totals.returned} />
          </div>
        </CardHeader>
        <CardContent>
          <MedicineRows rows={returns} at="returnedAt" by="returnedByName" empty="Nothing returned." />
        </CardContent>
      </Card>
      {returning && <ReturnDialog admission={admission} issue={returning} onClose={() => setReturning(null)} />}
    </div>
  );
}
