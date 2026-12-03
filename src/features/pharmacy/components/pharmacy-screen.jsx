"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, Receipt, Trash2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { BillPaymentDialog } from "@/features/billing/components/bill-payment-dialog";
import { DiscountTypeSelect, NONE, Totals, describeDiscount, readDiscount } from "@/features/billing/components/discount-parts";
import { PatientLookup } from "@/features/billing/components/patient-lookup";
import { computeBill, toPaise } from "@/features/billing/rules/bill-rules";
import { UNITS } from "@/features/inventory/constants/inventory-constants";
import { createSaleAction } from "../actions/pharmacy-actions";
import { allocateFefo } from "../rules/pharmacy-rules";
import { PendingPrescriptions } from "./pending-prescriptions";
import { PrescriptionPanel } from "./prescription-panel";

const AUTO = "auto";

// The pharmacy counter. The sale is built here (nothing is saved until "Save sale"): medicines are added with the batches chosen earliest expiry
// first (or a batch of your choice), lines can be edited in the row and removed. The RATE of a line is the batch's MRP, taken on the server;
// the server also checks stock, expiry, prescriptions and discounts again, and takes the stock out of the batches in the same transaction.
//   options: { today, items: [{ id, code, name, unit, batches: [{ id, batchNo, expiryDate, qtyOnHand, mrp, nearExpiry }] }], canDiscount, canTakePayments }
export function PharmacyScreen({ options }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [mode, setMode] = useState("prescription"); // "prescription" = from a consultation's prescription, "counter" = over the counter
  const [patient, setPatient] = useState(null);
  const [customer, setCustomer] = useState({ name: "", mobile: "" });
  const [consultationId, setConsultationId] = useState(null);
  const [lines, setLines] = useState([]); // { batchId, quantity, discount, discountReason, prescriptionId }
  const [billDiscount, setBillDiscount] = useState({ type: NONE, value: "", reason: "" });
  const [notice, setNotice] = useState(null);
  const [payOpen, setPayOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  // batchId -> { item, batch }: the stock the screen was loaded with.
  const byBatch = useMemo(() => {
    const map = new Map();
    for (const item of options.items) for (const batch of item.batches) map.set(batch.id, { item, batch });
    return map;
  }, [options.items]);
  const itemById = useMemo(() => new Map(options.items.map((i) => [i.id, i])), [options.items]);

  // Units of a batch not yet on the sale.
  const freeOf = (batch, current = lines) => batch.qtyOnHand - (current.find((l) => l.batchId === batch.id)?.quantity ?? 0);
  const stockOf = (itemId) => (itemById.get(itemId)?.batches ?? []).reduce((t, b) => t + freeOf(b), 0);

  const priced = lines.map((l) => ({ rate: byBatch.get(l.batchId)?.batch.mrp ?? "0.00", quantity: l.quantity, discount: l.discount }));
  const billDiscountRead = readDiscount(billDiscount.type, billDiscount.value, billDiscount.reason);
  const worked = computeBill(priced, billDiscountRead.discount);
  const prescriptionMode = mode === "prescription";
  const hasParty = prescriptionMode ? Boolean(patient) && consultationId !== null : true;
  const needsPayment = Boolean(options.canTakePayments && toPaise(worked.total) > 0);
  const blocker = prescriptionMode && !patient
    ? "Find the patient first."
    : prescriptionMode && consultationId === null
      ? "Add at least one prescribed medicine."
      : billDiscountRead.error && billDiscount.type !== NONE
        ? `Sale discount: ${billDiscountRead.error}`
        : (worked.problems[0] ?? null);

  function resetAll() {
    setPatient(null);
    setCustomer({ name: "", mobile: "" });
    setConsultationId(null);
    setLines([]);
    setBillDiscount({ type: NONE, value: "", reason: "" });
    setNotice(null);
    setSubmitError(null);
  }

  // Adds `quantity` of an item to the sale. `batchId` null = earliest expiry first across the item's batches. Returns an error text or null.
  function addToSale({ item, quantity, batchId = null, discount = null, discountReason = null, prescriptionId = null }) {
    let next = [...lines];
    let left = quantity;
    const batches = item.batches;
    const plan = batchId
      ? [{ batchId, quantity }]
      : allocateFefo(
          batches.map((b) => ({ id: b.id, expiryDate: b.expiryDate, qtyOnHand: freeOf(b, next) })),
          quantity,
        ).allocations;
    const planned = plan.reduce((t, a) => t + a.quantity, 0);
    for (const a of plan) {
      const batch = batches.find((b) => b.id === a.batchId);
      if (!batch) return "That batch is not available.";
      const existing = next.find((l) => l.batchId === batch.id);
      if (a.quantity > freeOf(batch, next)) return `Batch ${batch.batchNo}: only ${freeOf(batch, next)} ${UNITS[item.unit] ?? item.unit} left.`;
      if (existing && existing.prescriptionId !== prescriptionId) return `Batch ${batch.batchNo} is already on the sale for something else. Edit its row to change the quantity.`;
      next = existing
        ? next.map((l) => (l.batchId === batch.id ? { ...l, quantity: l.quantity + a.quantity } : l))
        : [...next, { batchId: batch.id, quantity: a.quantity, discount, discountReason, prescriptionId }];
      left -= a.quantity;
    }
    setLines(next);
    if (left > 0) return `Only ${planned} ${UNITS[item.unit] ?? item.unit} could be added: that is all the stock there is.`;
    return null;
  }

  function dispense(consultation, line) {
    setNotice(null);
    if (consultationId !== null && consultationId !== consultation) {
      setNotice("This sale already dispenses another prescription. Save it first, then dispense this one.");
      return;
    }
    const item = itemById.get(line.itemId);
    if (!item) return setNotice(`${line.medicineName} is out of stock.`);
    const quantity = Math.min(line.remaining ?? line.quantity ?? 1, stockOf(line.itemId)) || 1;
    const problem = addToSale({ item, quantity, prescriptionId: line.prescriptionId });
    setConsultationId(consultation);
    setNotice(problem ?? (quantity < (line.remaining ?? line.quantity ?? 1) ? `Only ${quantity} could be added: that is all the stock there is.` : null));
  }

  async function saveSale(payments) {
    const result = await unwrapAction(
      createSaleAction({
        patientId: patient?.id ?? null,
        consultationId: prescriptionMode ? consultationId : null,
        customerName: !patient ? customer.name : null,
        customerMobile: !patient ? customer.mobile : null,
        lines: lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity, discount: l.discount, discountReason: l.discountReason, prescriptionId: l.prescriptionId })),
        discount: billDiscountRead.discount,
        discountReason: billDiscountRead.discount ? billDiscountRead.reason : null,
        payments,
      }),
    );
    notifySaved({ entity: "sale", name: `${result.saleNo} · ${formatRupees(result.totalAmount)}${toPaise(result.balance) > 0 ? ` · balance ${formatRupees(result.balance)}` : ""}`, isEdit: false });
    resetAll();
    router.refresh(); // today's sales and the stock
  }

  function onSave() {
    setSubmitError(null);
    if (needsPayment) return setPayOpen(true); // the payment is asked for in a dialog before anything is saved
    startTransition(async () => {
      try {
        await saveSale([]);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the sale", message);
      }
    });
  }

  // "Open" on a pending block: the patient goes on the counter in prescription mode (another patient's lines are cleared first).
  function openPending(group) {
    if (patient?.id !== group.patientId) {
      setLines([]);
      setConsultationId(null);
      setNotice(null);
      setSubmitError(null);
    }
    setMode("prescription");
    setPatient({ id: group.patientId, uhid: group.uhid, fullName: group.patientName, mobileNo: "" });
  }

  const dispensing = Object.fromEntries(lines.filter((l) => l.prescriptionId).map((l) => [l.prescriptionId, true]));

  return (
    <div className="flex flex-col gap-3">
      <SavingOverlay show={pending} />

      <PendingPrescriptions pending={options.pending ?? []} onOpen={openPending} canPrint={Boolean(options.canPrint)} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Customer</CardTitle>
          <CardDescription>Dispense a patient&apos;s prescription, or sell over the counter to a patient or to anyone.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Tabs
            value={mode}
            onValueChange={(value) => {
              setMode(value);
              resetAll();
            }}
          >
            <TabsList>
              <TabsTrigger value="prescription">Prescription sale</TabsTrigger>
              <TabsTrigger value="counter">Counter sale</TabsTrigger>
            </TabsList>
          </Tabs>
          <PatientLookup
            selected={patient}
            onSelect={setPatient}
            onClear={() => {
              setPatient(null);
              if (prescriptionMode) {
                setLines([]);
                setConsultationId(null);
              }
            }}
            noneHint={prescriptionMode ? "Register the patient first." : "Or type the customer's name below."}
          />
          {!prescriptionMode && !patient && (
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field className="gap-1">
                <FieldLabel htmlFor="customerName" className="text-xs">Customer name</FieldLabel>
                <Input id="customerName" value={customer.name} maxLength={120} autoComplete="off" onChange={(e) => setCustomer((c) => ({ ...c, name: e.target.value }))} />
                <FieldDescription className="text-xs">Optional.</FieldDescription>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="customerMobile" className="text-xs">Mobile number</FieldLabel>
                <Input id="customerMobile" inputMode="numeric" value={customer.mobile} maxLength={15} autoComplete="off" onChange={(e) => setCustomer((c) => ({ ...c, mobile: e.target.value.replace(/\D/g, "") }))} />
                <FieldDescription className="text-xs">Optional.</FieldDescription>
              </Field>
            </div>
          )}
        </CardContent>
      </Card>

      {prescriptionMode && patient && <PrescriptionPanel patientId={patient.id} dispensing={dispensing} stockOf={stockOf} onDispense={dispense} />}
      {notice && (
        <p role="status" className="text-sm text-chart-3">
          {notice}
        </p>
      )}

      <AddMedicine options={options} freeOf={freeOf} onAdd={addToSale} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Sale</CardTitle>
          <CardDescription>{lines.length === 0 ? "No medicines added yet." : `${lines.length} ${lines.length === 1 ? "batch line" : "batch lines"} on this sale.`}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <LinesTable
            lines={lines}
            byBatch={byBatch}
            worked={worked}
            canDiscount={options.canDiscount}
            onChange={(index, next) => setLines((current) => current.map((l, i) => (i === index ? next : l)))}
            onRemove={(index) => {
              const next = lines.filter((_, i) => i !== index);
              setLines(next);
              if (!next.some((l) => l.prescriptionId)) setConsultationId(null);
            }}
          />
          {lines.length > 0 && <Totals worked={worked} canDiscount={options.canDiscount} billDiscount={billDiscount} onBillDiscount={setBillDiscount} error={billDiscount.type !== NONE ? billDiscountRead.error : null} />}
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
        <Button type="button" onClick={onSave} disabled={pending || !online || lines.length === 0 || Boolean(blocker) || !hasParty}>
          <Receipt />
          {pending ? "Saving..." : needsPayment ? "Save and take payment" : "Save sale"}
        </Button>
        <Button type="button" variant="outline" onClick={resetAll} disabled={pending || (lines.length === 0 && !patient && !customer.name && !customer.mobile)}>
          Clear
        </Button>
        {blocker && lines.length > 0 && <span className="text-sm text-muted-foreground">{blocker}</span>}
      </div>

      <BillPaymentDialog
        open={payOpen}
        onOpenChange={(open) => !pending && setPayOpen(open)}
        title="Payment"
        description={`${patient ? `${patient.fullName} · ${patient.uhid}` : customer.name || "Counter customer"} · sale ${formatRupees(worked.total)}. Enter what was received; anything not paid now stays on the sale.`}
        total={worked.total}
        submitLabel="Save sale"
        allowSkip
        onSubmit={(payments) => saveSale(payments)}
      />
    </div>
  );
}

// Choose a medicine and a quantity; the batches are picked earliest expiry first unless a batch is chosen.
function AddMedicine({ options, freeOf, onAdd }) {
  const [itemId, setItemId] = useState("");
  const [batchId, setBatchId] = useState(AUTO);
  const [quantity, setQuantity] = useState("1");
  const [dType, setDType] = useState(NONE);
  const [dValue, setDValue] = useState("");
  const [dReason, setDReason] = useState("");
  const [error, setError] = useState(null);

  const item = options.items.find((i) => String(i.id) === itemId) ?? null;
  const available = item ? item.batches.reduce((t, b) => t + freeOf(b), 0) : 0;
  const earliest = item ? item.batches.filter((b) => freeOf(b) > 0).sort((a, b) => (a.expiryDate ?? "9999").localeCompare(b.expiryDate ?? "9999"))[0] : null;

  function add() {
    setError(null);
    if (!item) return setError("Choose a medicine.");
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1) return setError("The quantity must be a whole number, at least 1.");
    const read = readDiscount(dType, dValue, dReason);
    if (read.error) return setError(read.error);
    const problem = onAdd({ item, quantity: qty, batchId: batchId === AUTO ? null : Number(batchId), discount: read.discount, discountReason: read.reason });
    if (problem) setError(problem);
    else {
      setItemId("");
      setBatchId(AUTO);
      setQuantity("1");
      setDType(NONE);
      setDValue("");
      setDReason("");
    }
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Add medicine</CardTitle>
        <CardDescription>Only medicines with stock that has not expired are listed. Leave the batch on automatic to take the earliest expiry first.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field className="gap-1 sm:col-span-2">
            <FieldLabel htmlFor="phItem" className="text-xs">Medicine</FieldLabel>
            <SearchableSelect
              id="phItem"
              value={itemId}
              onValueChange={(v) => {
                setItemId(v);
                setBatchId(AUTO);
              }}
              options={options.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))}
              placeholder="Type to search medicines"
            />
            {item && (
              <FieldDescription className="text-xs">
                {available} {UNITS[item.unit] ?? item.unit} available{earliest ? ` · earliest expiry ${earliest.expiryDate ?? "none"} · MRP ${formatRupees(earliest.mrp)}` : ""}.
              </FieldDescription>
            )}
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="phBatch" className="text-xs">Batch</FieldLabel>
            <Select value={batchId} onValueChange={setBatchId} disabled={!item}>
              <SelectTrigger id="phBatch" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Automatic (earliest expiry)</SelectItem>
                {item?.batches.map((b) => (
                  <SelectItem key={b.id} value={String(b.id)} disabled={freeOf(b) <= 0}>
                    {b.batchNo} · {b.expiryDate ?? "no expiry"} · {freeOf(b)} left · {formatRupees(b.mrp)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="phQty" className="text-xs">Quantity</FieldLabel>
            <Input id="phQty" inputMode="numeric" value={quantity} maxLength={6} autoComplete="off" onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
          </Field>
        </div>
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {options.canDiscount && (
            <>
              <Field className="gap-1">
                <FieldLabel htmlFor="phDiscountType" className="text-xs">Line discount</FieldLabel>
                <DiscountTypeSelect id="phDiscountType" value={dType} onValueChange={setDType} className="w-full" />
              </Field>
              {dType !== NONE && (
                <>
                  <Field className="gap-1">
                    <FieldLabel htmlFor="phDiscountValue" className="text-xs">{dType === "PERCENT" ? "Discount (%)" : "Discount (₹)"}</FieldLabel>
                    <Input id="phDiscountValue" inputMode="decimal" value={dValue} autoComplete="off" onChange={(e) => setDValue(e.target.value)} />
                  </Field>
                  <Field className="gap-1 sm:col-span-2">
                    <FieldLabel htmlFor="phDiscountReason" className="text-xs after:ml-0.5 after:text-destructive after:content-['*']">Reason for the discount</FieldLabel>
                    <Input id="phDiscountReason" value={dReason} maxLength={150} autoComplete="off" onChange={(e) => setDReason(e.target.value)} />
                  </Field>
                </>
              )}
            </>
          )}
          <div className="flex items-end">
            <Button type="button" onClick={add} className="max-sm:w-full">
              <Plus />
              Add medicine
            </Button>
          </div>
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

// The batch lines of the sale: pencil edits the quantity and discount in the row, the red bin removes the line.
function LinesTable({ lines, byBatch, worked, canDiscount, onChange, onRemove }) {
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState({ quantity: "", dType: NONE, dValue: "", dReason: "" });
  const [error, setError] = useState(null);
  const columns = canDiscount ? 9 : 7;

  function startEdit(index) {
    const l = lines[index];
    setEditing(index);
    setDraft({ quantity: String(l.quantity), dType: l.discount?.type ?? NONE, dValue: l.discount?.value ?? "", dReason: l.discountReason ?? "" });
    setError(null);
  }

  function commit(index) {
    const line = lines[index];
    const { batch, item } = byBatch.get(line.batchId);
    const qty = Number(draft.quantity);
    if (!Number.isInteger(qty) || qty < 1) return setError("The quantity must be a whole number, at least 1.");
    if (qty > batch.qtyOnHand) return setError(`Batch ${batch.batchNo}: only ${batch.qtyOnHand} ${UNITS[item.unit] ?? item.unit} in stock.`);
    const read = readDiscount(draft.dType, draft.dValue, draft.dReason);
    if (read.error) return setError(read.error);
    if (read.discount && computeBill([{ rate: batch.mrp, quantity: qty, discount: read.discount }]).problems.length > 0) return setError("The discount is more than the amount.");
    onChange(index, { ...line, quantity: qty, discount: read.discount, discountReason: read.reason });
    setEditing(null);
    setError(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Medicine</TableHead>
            <TableHead>Batch</TableHead>
            <TableHead className="w-24 text-right">Qty</TableHead>
            <TableHead className="w-28 text-right max-md:hidden">MRP</TableHead>
            <TableHead className="w-32 text-right">Amount</TableHead>
            {canDiscount && <TableHead className="w-56">Discount</TableHead>}
            {canDiscount && <TableHead className="w-32 text-right">Net</TableHead>}
            <TableHead className="w-24" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns} className="py-8 text-center text-muted-foreground">
                No medicines added yet.
              </TableCell>
            </TableRow>
          )}
          {lines.map((line, index) => {
            const found = byBatch.get(line.batchId);
            const isEditing = editing === index;
            const w = worked.lines[index];
            return (
              <TableRow key={line.batchId}>
                <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                <TableCell>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">
                      {found?.item.name} {line.prescriptionId && <Badge variant="outline" className="ml-1">Rx</Badge>}
                    </span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{found?.item.code}</span>
                  </div>
                </TableCell>
                <TableCell>
                  <span className="font-mono text-xs">{found?.batch.batchNo}</span>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    {found?.batch.expiryDate ?? "no expiry"}
                    {found?.batch.nearExpiry && <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Near expiry</Badge>}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? (
                    <Input aria-label="Quantity" inputMode="numeric" className="h-8 w-20 text-right" value={draft.quantity} maxLength={6} onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value.replace(/\D/g, "") }))} />
                  ) : (
                    line.quantity
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(found?.batch.mrp ?? "0")}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatRupees(w?.amount ?? "0")}</TableCell>
                {canDiscount && (
                  <TableCell>
                    {isEditing ? (
                      <div className="flex flex-col gap-1">
                        <div className="flex gap-1">
                          <DiscountTypeSelect value={draft.dType} onValueChange={(v) => setDraft((d) => ({ ...d, dType: v }))} className="h-8 w-28" />
                          {draft.dType !== NONE && <Input aria-label="Discount" inputMode="decimal" className="h-8 w-20" value={draft.dValue} onChange={(e) => setDraft((d) => ({ ...d, dValue: e.target.value }))} />}
                        </div>
                        {draft.dType !== NONE && <Input aria-label="Reason for the discount" placeholder="Reason" className="h-8" maxLength={150} value={draft.dReason} onChange={(e) => setDraft((d) => ({ ...d, dReason: e.target.value }))} />}
                      </div>
                    ) : line.discount ? (
                      <div className="flex min-w-0 flex-col">
                        <span className="tabular-nums text-chart-3">
                          −{formatRupees(w?.discount ?? "0")} <span className="text-xs text-muted-foreground">({describeDiscount(line.discount)})</span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground" title={line.discountReason}>
                          {line.discountReason}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                )}
                {canDiscount && <TableCell className="text-right font-medium tabular-nums">{formatRupees(w?.net ?? "0")}</TableCell>}
                <TableCell>
                  <div className="flex justify-end gap-1">
                    {isEditing ? (
                      <>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Save row" onClick={() => commit(index)}>
                          <Check className="text-chart-2" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel edit" onClick={() => setEditing(null)}>
                          <X />
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${found?.item.name}`} onClick={() => startEdit(index)}>
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${found?.item.name}`}
                          className="text-destructive hover:text-destructive"
                          onClick={() => {
                            if (editing !== null) setEditing(null);
                            onRemove(index);
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        {lines.length > 0 && !canDiscount && (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={5} className="text-right font-medium">
                Total
              </TableCell>
              <TableCell className="text-right text-base font-semibold tabular-nums">{formatRupees(worked.total)}</TableCell>
              <TableCell />
            </TableRow>
          </TableFooter>
        )}
      </Table>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
