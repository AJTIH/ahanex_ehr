"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileCheck2, Plus, Save } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { normalizeAmount } from "@/features/consultation-fee/rules/fee-rules";
import { gstRateLabel, normalizeGstRate, sameGstRate } from "@/features/gst-rate/rules/gst-rate-rules";
import { savePurchaseOrderAction, updatePurchaseOrderAction } from "../actions/purchase-actions";
import { documentTotals, lineFigures, supplyType } from "../rules/purchase-rules";
import { ItemLookup } from "./item-lookup";
import { PoLinesTable } from "./po-lines-table";
import { PoTotals, money } from "./po-totals";
import { SupplierLookup } from "./supplier-lookup";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const MISSING_STATE = "The state cannot be worked out: set the clinic's state in Settings and the supplier's state on the supplier, then reload. The order cannot be saved until then.";

// The GST rate a new line starts with: the item's default when it is in force, else none (the user must choose: it is required).
const startingRate = (gstRates, item) => (item?.defaultGstRate ? (gstRates.find((r) => sameGstRate(r, item.defaultGstRate)) ?? "") : "");

// The purchase order desk (the same layout as the procedure billing desk): header card, "Add item" card, lines, a summary and the buttons.
// Nothing is saved until a button is pressed; the server checks everything again. The figures here come from the same functions the server uses.
//   options: from purchaseOrderService.formOptions { today, clinicStateCode, suppliers, stores, items, gstRates }
//   mode: "REGULAR" (save a draft, or save and issue) | "DIRECT" (issued as it is made)
//   initial: null for a new order, or the draft being edited { id, poNo, poType, supplierId, departmentId, poDate, expectedDate, notes, lines: [{ itemId, itemName, itemCode, unit, hsnCode, quantity, unitCost, discountPercent, gstRate }] }
export function PoScreen({ options, mode = "REGULAR", initial = null, canIssue = true }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const editing = Boolean(initial);
  const direct = !editing && mode === "DIRECT";
  const defaultStore = options.stores.find((s) => s.isDefault) ?? options.stores[0] ?? null;

  const [head, setHead] = useState({
    supplierId: initial ? String(initial.supplierId) : "",
    departmentId: initial?.departmentId ? String(initial.departmentId) : defaultStore ? String(defaultStore.id) : "",
    poDate: initial?.poDate ?? options.today,
    expectedDate: initial?.expectedDate ?? "",
    notes: initial?.notes ?? "",
  });
  const [lines, setLines] = useState(() => (initial?.lines ?? []).map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitCost: l.unitCost, discountPercent: l.discountPercent, gstRate: l.gstRate })));
  const [requestId, setRequestId] = useState(() => crypto.randomUUID()); // one per attempt: a retry of the same save never makes two orders
  const [intent, setIntent] = useState(null); // "DRAFT" | "ISSUE" while the issue dialog is open / a save runs
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [done, setDone] = useState(false); // saved: Save stays off until the page has moved on
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const itemsById = useMemo(() => {
    const map = new Map(options.items.map((i) => [i.id, i]));
    for (const l of initial?.lines ?? []) if (!map.has(l.itemId)) map.set(l.itemId, { id: l.itemId, name: l.itemName, code: l.itemCode, unit: l.unit, hsnCode: l.hsnCode });
    return map;
  }, [options.items, initial]);

  const supplier = options.suppliers.find((s) => String(s.id) === head.supplierId) ?? null;
  const supply = supplier ? supplyType(supplier.stateCode, options.clinicStateCode) : null;
  const stateMissing = Boolean(supplier) && supply === null;
  const missingState = `${MISSING_STATE} ${!options.clinicStateCode ? "Missing: the clinic's state (Settings → Campus)." : "Missing: this supplier's state."}`;

  // Live figures: the same functions as the server (lineFigures / documentTotals). Until the supply is known the CGST / SGST split is shown.
  const figures = lines.map((l) => lineFigures({ quantity: l.quantity, unitCost: l.unitCost, discountPercent: l.discountPercent, gstRate: l.gstRate, supply: supply ?? "INTRA" }));
  const totals = documentTotals(figures);

  const blocker = !supplier
    ? "Choose the supplier."
    : stateMissing
      ? missingState
      : !head.departmentId
        ? "Choose the receiving store."
        : !head.poDate
          ? "Enter the order date."
          : head.expectedDate && head.expectedDate < head.poDate
            ? "The expected date cannot be before the order date."
            : null;
  const cannotSave = pending || done || !online || lines.length === 0 || Boolean(blocker);

  function submit(chosen) {
    setSubmitError(null);
    setIntent(chosen);
    startTransition(async () => {
      const data = {
        poType: editing ? initial.poType : mode,
        supplierId: Number(head.supplierId),
        departmentId: head.departmentId ? Number(head.departmentId) : null,
        poDate: head.poDate,
        expectedDate: head.expectedDate || null,
        notes: head.notes.trim() || null,
        lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitCost: l.unitCost, discountPercent: l.discountPercent, gstRate: l.gstRate })),
        requestId,
        intent: chosen,
      };
      try {
        const result = await unwrapAction(editing ? updatePurchaseOrderAction(initial.id, { ...data, poId: initial.id }) : savePurchaseOrderAction(data));
        notifySaved({ entity: "purchase order", name: `${result.poNo} · ${chosen === "ISSUE" ? "issued" : "saved as a draft"}`, isEdit: editing });
        setRequestId(crypto.randomUUID());
        setDone(true);
        setConfirmOpen(false);
        router.push(`/purchase/orders/${result.id}`);
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the purchase order", message);
      } finally {
        setIntent(null);
      }
    });
  }

  const title = editing ? `Edit purchase order ${initial.poNo}` : direct ? "Direct purchase order" : "New purchase order";

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Order</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="poSupplier" className={`text-[11px] ${REQUIRED}`}>Supplier</FieldLabel>
                <SupplierLookup suppliers={options.suppliers} value={head.supplierId} onValueChange={(value) => { setHead((h) => ({ ...h, supplierId: value })); setSubmitError(null); }} />
              </Field>
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="poStore" className={`text-[11px] ${REQUIRED}`}>Receiving store</FieldLabel>
                <Select value={head.departmentId} onValueChange={(value) => setHead((h) => ({ ...h, departmentId: value }))}>
                  <SelectTrigger id="poStore" className="w-full">
                    <SelectValue placeholder="Choose the store" />
                  </SelectTrigger>
                  <SelectContent>
                    {options.stores.map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="poDate" className={`text-[11px] ${REQUIRED}`}>Order date</FieldLabel>
                <Input id="poDate" type="date" value={head.poDate} onChange={(e) => setHead((h) => ({ ...h, poDate: e.target.value }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="poExpected" className="text-[11px]">Expected date</FieldLabel>
                <Input id="poExpected" type="date" value={head.expectedDate} min={head.poDate || undefined} onChange={(e) => setHead((h) => ({ ...h, expectedDate: e.target.value }))} />
              </Field>
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="poNotes" className="text-[11px]">Notes</FieldLabel>
                <Input id="poNotes" value={head.notes} maxLength={250} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, notes: e.target.value }))} />
              </Field>
              {supplier && (
                <p className="text-[11px] text-muted-foreground sm:col-span-2 lg:col-span-4">
                  {supplier.name} · GSTIN {supplier.gstin ?? "not set"} · state {supplier.stateCode ?? "not set"}
                  {supply ? ` · ${supply === "INTER" ? "other state: IGST applies" : "same state: CGST and SGST apply"}` : ""}
                </p>
              )}
            </CardContent>
          </Card>

          {stateMissing && (
            <Alert variant="destructive">
              <AlertDescription>{missingState}</AlertDescription>
            </Alert>
          )}

          <AddItem options={options} lines={lines} onAdd={(line) => setLines((current) => [...current, line])} />

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Items</CardTitle>
            </CardHeader>
            <CardContent>
              <PoLinesTable
                lines={lines}
                figures={figures}
                itemsById={itemsById}
                supply={supply}
                gstRates={options.gstRates}
                onChange={(index, next) => setLines((current) => current.map((l, i) => (i === index ? next : l)))}
                onRemove={(index) => setLines((current) => current.filter((_, i) => i !== index))}
              />
            </CardContent>
          </Card>

          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          {!online && (
            <p role="status" className="text-sm text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
            {direct ? (
              <Button type="button" onClick={() => setConfirmOpen(true)} disabled={cannotSave}>
                <FileCheck2 />
                {pending ? "Saving..." : "Issue purchase order"}
              </Button>
            ) : (
              <>
                <Button type="button" variant={editing ? "default" : "outline"} onClick={() => submit("DRAFT")} disabled={cannotSave}>
                  <Save />
                  {pending && intent === "DRAFT" ? "Saving..." : editing ? "Save changes" : "Save draft"}
                </Button>
                {canIssue && (
                  <Button type="button" onClick={() => setConfirmOpen(true)} disabled={cannotSave}>
                    <FileCheck2 />
                    {pending && intent === "ISSUE" ? "Issuing..." : editing ? "Issue" : "Save and issue"}
                  </Button>
                )}
              </>
            )}
            {blocker && lines.length > 0 && !stateMissing && <span className="text-sm text-muted-foreground">{blocker}</span>}
          </div>
        </div>
        <aside>
          <PoTotals totals={totals} supply={supply} />
        </aside>
      </div>

      {canIssue && (
      <AlertDialog open={confirmOpen} onOpenChange={(open) => !pending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Issue this purchase order?</AlertDialogTitle>
            <AlertDialogDescription>
              {lines.length} {lines.length === 1 ? "item" : "items"}, total {money(totals.totalAmount)}
              {supplier ? ` to ${supplier.name}` : ""}. An issued order can no longer be edited; it can be cancelled until goods are received.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>Not yet</AlertDialogCancel>
            <AlertDialogAction type="button" disabled={cannotSave} onClick={() => submit("ISSUE")}>
              Issue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      )}
    </div>
  );
}

// Choose an item: the rate starts at the item's last cost and the GST rate at its default (the GST rate is required, so it can be changed
// but never left blank). A line is added once per item; its row is edited in place.
function AddItem({ options, lines, onAdd }) {
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [rate, setRate] = useState("");
  const [discount, setDiscount] = useState("0");
  const [gstRate, setGstRate] = useState("");
  const [error, setError] = useState(null);

  const item = options.items.find((i) => String(i.id) === itemId) ?? null;

  function choose(value) {
    setItemId(value);
    setError(null);
    const next = options.items.find((i) => String(i.id) === value);
    setRate(next?.lastCost ?? "");
    setGstRate(startingRate(options.gstRates, next));
  }

  function add() {
    setError(null);
    if (!item) return setError("Choose an item.");
    if (lines.some((l) => l.itemId === item.id)) return setError(`${item.name} is already on the order. Edit its row to change the quantity.`);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000000) return setError("The quantity must be a whole number, at least 1.");
    const unitCost = normalizeAmount(rate);
    if (unitCost === null) return setError("Enter the cost per unit, for example 12.50.");
    const discountPercent = normalizeGstRate(discount === "" ? "0" : discount);
    if (discountPercent === null) return setError("Enter the discount as a percent from 0 to 100.");
    if (!gstRate) return setError("Choose the GST rate.");
    onAdd({ itemId: item.id, quantity: qty, unitCost, discountPercent, gstRate });
    setItemId("");
    setQuantity("1");
    setRate("");
    setDiscount("0");
    setGstRate("");
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Add item</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <Field className="w-72 gap-1">
            <FieldLabel htmlFor="poItem" className="text-[11px]">Item</FieldLabel>
            <ItemLookup items={options.items} value={itemId} onValueChange={choose} />
          </Field>
          <Field className="w-20 gap-1">
            <FieldLabel htmlFor="poQuantity" className="text-[11px]">Qty</FieldLabel>
            <Input id="poQuantity" inputMode="numeric" value={quantity} maxLength={7} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field className="w-24 gap-1">
            <FieldLabel htmlFor="poRate" className="text-[11px]">Rate (₹)</FieldLabel>
            <Input id="poRate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!item} autoComplete="off" />
          </Field>
          <Field className="w-20 gap-1">
            <FieldLabel htmlFor="poDiscount" className="text-[11px]">Disc %</FieldLabel>
            <Input id="poDiscount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} disabled={!item} autoComplete="off" />
          </Field>
          <Field className="w-28 gap-1">
            <FieldLabel htmlFor="poGst" className={`text-[11px] ${REQUIRED}`}>GST %</FieldLabel>
            <Select value={gstRate} onValueChange={setGstRate} disabled={!item}>
              <SelectTrigger id="poGst" className="w-full">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {options.gstRates.map((r) => (
                  <SelectItem key={r} value={r}>
                    {gstRateLabel(r)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Button type="button" onClick={add} className="mt-5 max-sm:w-full">
            <Plus />
            Add
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
