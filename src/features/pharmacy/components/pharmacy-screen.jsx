"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, Receipt, Trash2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { patientAddressForBillAction } from "@/features/billing/actions/bill-actions";
import { BillDiscountFields, DiscountTypeSelect, NONE, Totals, describeDiscount, readDiscount } from "@/features/billing/components/discount-parts";
import { BillPaymentDialog } from "@/features/billing/components/bill-payment-dialog";
import { BillsViewer } from "@/features/billing/components/bills-viewer";
import { PatientLookup } from "@/features/billing/components/patient-lookup";
import { computeBill, fromPaise, toPaise } from "@/features/billing/rules/bill-rules";
import { UNITS } from "@/features/inventory/constants/inventory-constants";
import { createSaleAction, getSaleForEditAction, searchSalesAction } from "../actions/pharmacy-actions";
import { allocateFefo, computeSaleTax } from "../rules/pharmacy-rules";
import { PendingPrescriptions } from "./pending-prescriptions";
import { pharmacyOps } from "./pharmacy-ops";

const AUTO = "auto";
const NO_EDIT = { items: [], bonus: {} };
const NO_CUSTOMER = { name: "", mobile: "", age: "", sex: "" };
const SEXES = [["MALE", "Male"], ["FEMALE", "Female"], ["OTHER", "Other"]];
const SALES_OPS = { ...pharmacyOps, title: "Saved sales" };

// The saved sale's lines come back with their own item and batch (a batch can have sold out since): they are added to the stock the screen was
// loaded with, and the quantities of the old sale count as free again (the old sale is cancelled, and its stock put back, when the edit is saved).
function withEditStock(items, edit) {
  if (edit.items.length === 0) return items;
  const map = new Map(items.map((i) => [i.id, { ...i, batches: [...i.batches] }]));
  for (const { item, batch } of edit.items) {
    const entry = map.get(item.id) ?? { ...item, batches: [] };
    if (!entry.batches.some((b) => b.id === batch.id)) entry.batches.push({ ...batch, qtyOnHand: 0, nearExpiry: false });
    map.set(item.id, entry);
  }
  return [...map.values()];
}

// The pharmacy counter. The sale is built here (nothing is saved until "Save sale"): medicines are added with the batches chosen earliest expiry
// first (or a batch of your choice), lines can be edited in the row and removed. The RATE of a line is the batch's MRP and the GST rate is the
// batch's (from its goods receipt), both taken on the server; GST is added on top and split into CGST and SGST. The server also checks stock,
// expiry, prescriptions and discounts again, and takes the stock out of the batches in the same transaction.
//   options: { today, items: [{ id, code, name, unit, batches: [{ id, batchNo, expiryDate, qtyOnHand, mrp, gstRate, nearExpiry }] }], canDiscount, canTakePayments }
//   viewer: { today, rights } for the saved-sales window (null = the user may not view sales)
export function PharmacyScreen({ options, viewer = null }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [mode, setMode] = useState("prescription"); // "prescription" = from a consultation's prescription, "counter" = over the counter
  const [patient, setPatient] = useState(null);
  const [customer, setCustomer] = useState(NO_CUSTOMER);
  const [consultationId, setConsultationId] = useState(null);
  const [lines, setLines] = useState([]); // { batchId, quantity, discount, discountReason, prescriptionId }
  const [shortages, setShortages] = useState([]); // prescribed medicines that could not be put on the sale (out of stock / not in the stock list): shown in red, never saved
  const [billDiscount, setBillDiscount] = useState({ type: NONE, value: "", reason: "" });
  const [notice, setNotice] = useState(null);
  const [payOpen, setPayOpen] = useState(false);
  const [editing, setEditing] = useState(null); // { id, saleNo } of the sale being edited (saving replaces it)
  const [edit, setEdit] = useState(NO_EDIT);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const [patientAddress, setPatientAddress] = useState(null); // { id, text } of the selected patient
  useEffect(() => {
    if (!patient) return;
    let cancelled = false;
    unwrapAction(patientAddressForBillAction(patient.id))
      .then((text) => !cancelled && setPatientAddress({ id: patient.id, text }))
      .catch(() => !cancelled && setPatientAddress({ id: patient.id, text: null }));
    return () => {
      cancelled = true;
    };
  }, [patient]);

  const items = useMemo(() => withEditStock(options.items, edit), [options.items, edit]);
  // batchId -> { item, batch }: the stock the screen was loaded with.
  const byBatch = useMemo(() => {
    const map = new Map();
    for (const item of items) for (const batch of item.batches) map.set(batch.id, { item, batch });
    return map;
  }, [items]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // What a batch can give: its stock (plus what the sale being edited holds of it) less what is already on this sale.
  const capOf = (batch) => batch.qtyOnHand + (edit.bonus[batch.id] ?? 0);
  const freeOf = (batch, current = lines) => capOf(batch) - (current.find((l) => l.batchId === batch.id)?.quantity ?? 0);

  const priced = lines.map((l) => ({ rate: byBatch.get(l.batchId)?.batch.mrp ?? "0.00", quantity: l.quantity, discount: l.discount }));
  const billDiscountRead = readDiscount(billDiscount.type, billDiscount.value, billDiscount.reason);
  const worked = computeBill(priced, billDiscountRead.discount);
  const tax = computeSaleTax(worked, lines.map((l) => byBatch.get(l.batchId)?.batch.gstRate ?? "0"));
  const prescriptionMode = mode === "prescription";
  // A registered patient is enough: medicines opened from a pending request link the sale to that consultation, medicines added by hand do not.
  const hasParty = prescriptionMode ? Boolean(patient) : true;
  const needsPayment = Boolean(options.canTakePayments && toPaise(tax.payable) > 0);
  // A counter customer must be named and reachable (the server checks the same); age and sex are optional.
  const customerProblem = patient
    ? null
    : !customer.name.trim()
      ? "Enter the customer's name."
      : !/^\d{10,15}$/.test(customer.mobile)
        ? "Enter the customer's mobile number (10 to 15 digits)."
        : customer.age !== "" && Number(customer.age) > 130
          ? "Enter the age in years."
          : null;
  const blocker = prescriptionMode && !patient
    ? "Find the patient first."
    : !prescriptionMode && customerProblem
        ? customerProblem
        : billDiscountRead.error && billDiscount.type !== NONE
        ? `Sale discount: ${billDiscountRead.error}`
        : (worked.problems[0] ?? null);

  function resetAll() {
    setEditing(null);
    setEdit(NO_EDIT);
    setPatient(null);
    setCustomer(NO_CUSTOMER);
    setConsultationId(null);
    setLines([]);
    setShortages([]);
    setBillDiscount({ type: NONE, value: "", reason: "" });
    setNotice(null);
    setSubmitError(null);
  }

  // Pencil on a saved sale: its patient or customer, medicines and discounts come back onto the screen; saving cancels it (the stock goes back)
  // and issues a new sale.
  async function editSale(row) {
    try {
      const sale = await unwrapAction(getSaleForEditAction(row.id));
      setEdit({
        items: sale.lines.map((l) => ({ item: l.item, batch: l.batch })),
        bonus: Object.fromEntries(sale.lines.map((l) => [l.batchId, l.quantity])),
      });
      setMode(sale.consultationId ? "prescription" : "counter");
      setPatient(sale.patient);
      setCustomer(sale.customer ?? NO_CUSTOMER);
      setConsultationId(sale.consultationId);
      setLines(sale.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity, discount: l.discount, discountReason: l.discountReason, prescriptionId: l.prescriptionId })));
      setBillDiscount(sale.billDiscount ? { type: sale.billDiscount.type, value: sale.billDiscount.value, reason: sale.billDiscount.reason } : { type: NONE, value: "", reason: "" });
      setEditing({ id: sale.id, saleNo: sale.saleNo });
      setNotice(null);
      setSubmitError(null);
    } catch (error) {
      notifyError("Couldn't open the sale to edit", error?.message ?? "Try again.");
    }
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

  async function saveSale(payments) {
    const result = await unwrapAction(
      createSaleAction({
        patientId: patient?.id ?? null,
        consultationId: prescriptionMode ? consultationId : null,
        customerName: !patient ? customer.name : null,
        customerMobile: !patient ? customer.mobile : null,
        customerAge: !patient && customer.age !== "" ? Number(customer.age) : null,
        customerSex: !patient && customer.sex ? customer.sex : null,
        lines: lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity, discount: l.discount, discountReason: l.discountReason, prescriptionId: l.prescriptionId })),
        discount: billDiscountRead.discount,
        discountReason: billDiscountRead.discount ? billDiscountRead.reason : null,
        payments,
        replacesSaleId: editing?.id ?? null,
      }),
    );
    notifySaved({
      entity: "sale",
      name: `${result.saleNo} · ${formatRupees(result.totalAmount)}${toPaise(result.balance) > 0 ? ` · balance ${formatRupees(result.balance)}` : ""}${result.replaced ? ` · replaces ${result.replaced.saleNo} (credit note ${result.replaced.creditNoteNo})` : ""}`,
      isEdit: Boolean(result.replaced),
    });
    resetAll();
    router.refresh(); // the stock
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

  // "Open" on a pending request: the patient goes on the counter in prescription mode and EVERY prescribed medicine is put on the sale, its
  // batches chosen earliest expiry first (FEFO). A medicine with no stock (or not in the stock list) is listed in red with quantity 0 and is not saved.
  // A sale is for one consultation: opening another one replaces what was on the counter.
  function openPending(group) {
    const sameConsultation = consultationId === group.consultationId;
    let next = sameConsultation ? [...lines] : [];
    const missing = sameConsultation ? shortages.filter((s) => !group.lines.some((l) => l.prescriptionId === s.prescriptionId)) : [];
    for (const rx of group.lines) {
      if (next.some((l) => l.prescriptionId === rx.prescriptionId)) continue;
      const want = rx.remaining ?? rx.quantity ?? 1;
      const item = rx.itemId ? itemById.get(rx.itemId) : null;
      if (!item) {
        missing.push({ prescriptionId: rx.prescriptionId, medicineName: rx.medicineName, quantity: want, reason: "Not in the stock list" });
        continue;
      }
      const { allocations } = allocateFefo(item.batches.map((b) => ({ id: b.id, expiryDate: b.expiryDate, qtyOnHand: freeOf(b, next) })), want);
      let got = 0;
      for (const a of allocations) {
        if (next.some((l) => l.batchId === a.batchId)) continue; // that batch is already on the sale for another line
        next = [...next, { batchId: a.batchId, quantity: a.quantity, discount: null, discountReason: null, prescriptionId: rx.prescriptionId }];
        got += a.quantity;
      }
      if (got < want) missing.push({ prescriptionId: rx.prescriptionId, medicineName: rx.medicineName, quantity: want - got, reason: got === 0 ? "Out of stock" : `Short by ${want - got}` });
    }
    if (patient?.id !== group.patientId) setCustomer(NO_CUSTOMER);
    setMode("prescription");
    setPatient({ id: group.patientId, uhid: group.uhid, fullName: group.patientName, mobileNo: "" });
    setLines(next);
    setShortages(missing);
    setConsultationId(next.some((l) => l.prescriptionId) ? group.consultationId : null);
    setNotice(missing.length > 0 ? "Some prescribed medicines could not be added: they are marked in red." : null);
    setSubmitError(null);
  }

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      {editing && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-chart-3/40 bg-chart-3/10 px-3 py-1.5">
          <span>Editing sale <span className="font-mono">{editing.saleNo}</span>. Saving cancels it (the stock goes back, with a credit note) and issues a new sale.</span>
          <Button type="button" variant="ghost" size="sm" className="ml-auto h-6" onClick={resetAll} disabled={pending}>Stop editing</Button>
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="items-center border-b [.border-b]:pb-1.5">
              <CardTitle>Pharmacy Sales</CardTitle>
              <CardAction className="row-span-1 flex items-center gap-1.5 self-center">
                {viewer && <BillsViewer today={viewer.today} rights={viewer.rights} search={searchSalesAction} ops={SALES_OPS} label="View sales" title="Saved sales" buttonSize="sm" buttonClassName="h-7 gap-1 px-2 text-xs" onEdit={options.canEditSales ? editSale : undefined} />}
                <PendingPrescriptions pending={options.pending ?? []} onOpen={openPending} canPrint={Boolean(options.canPrint)} />
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-wrap items-start gap-3">
              <Tabs
                value={mode}
                onValueChange={(value) => {
                  setMode(value);
                  resetAll();
                }}
              >
                <TabsList className="h-8">
                  <TabsTrigger value="prescription">Prescription sale</TabsTrigger>
                  <TabsTrigger value="counter">Counter sale</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="min-w-64 flex-1">
                <PatientLookup
                  selected={patient}
                  onSelect={setPatient}
                  onClear={() => {
                    setPatient(null);
                    if (prescriptionMode) {
                      setLines([]);
                      setShortages([]);
                      setConsultationId(null);
                    }
                  }}
                  noneHint={prescriptionMode ? "Register the patient first." : "Or type the customer's name on the right."}
                />
              </div>
            </CardContent>
          </Card>

          {notice && (
            <p role="status" className="text-chart-3">
              {notice}
            </p>
          )}

          <AddMedicine items={items} canDiscount={options.canDiscount} freeOf={freeOf} onAdd={addToSale} />

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Sale</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <LinesTable
                lines={lines}
                shortages={shortages}
                onDismissShortage={(id) => setShortages((current) => current.filter((s) => s.prescriptionId !== id))}
                byBatch={byBatch}
                worked={worked}
                tax={tax}
                capOf={capOf}
                canDiscount={options.canDiscount}
                onChange={(index, next) => setLines((current) => current.map((l, i) => (i === index ? next : l)))}
                onRemove={(index) => {
                  const next = lines.filter((_, i) => i !== index);
                  setLines(next);
                  if (!next.some((l) => l.prescriptionId)) setConsultationId(null);
                }}
              />
              {lines.length > 0 && <BillDiscountFields canDiscount={options.canDiscount} billDiscount={billDiscount} onBillDiscount={setBillDiscount} error={billDiscount.type !== NONE ? billDiscountRead.error : null} />}
            </CardContent>
          </Card>

          {submitError && (
            <p role="alert" className="text-destructive">
              {submitError}
            </p>
          )}
          {!online && (
            <p role="status" className="text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
            <Button type="button" onClick={onSave} disabled={pending || !online || lines.length === 0 || Boolean(blocker) || !hasParty}>
              <Receipt />
              {pending ? "Saving..." : editing ? (needsPayment ? "Save changes and take payment" : "Save changes") : needsPayment ? "Save and take payment" : "Save sale"}
            </Button>
            <Button type="button" variant="outline" onClick={resetAll} disabled={pending || (lines.length === 0 && !patient && !customer.name && !customer.mobile && !customer.age && !customer.sex)}>
              Clear
            </Button>
            {blocker && lines.length > 0 && <span className="text-muted-foreground">{blocker}</span>}
          </div>
        </div>

        <aside className="flex flex-col gap-3 lg:sticky lg:top-3">
          {patient ? (
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="text-sm">Patient information</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-[4.5rem_1fr] items-baseline gap-x-2 gap-y-1.5 text-xs">
                  <dt className="text-[11px] text-muted-foreground">UHID</dt>
                  <dd className="font-mono">{patient.uhid}</dd>
                  <dt className="text-[11px] text-muted-foreground">Name</dt>
                  <dd className="font-medium">{patient.fullName}</dd>
                  <dt className="text-[11px] text-muted-foreground">Mobile</dt>
                  <dd>{patient.mobileNo || "—"}</dd>
                  <dt className="text-[11px] text-muted-foreground">Gender</dt>
                  <dd>{patient.gender ? patient.gender[0] + patient.gender.slice(1).toLowerCase() : "—"}</dd>
                  <dt className="text-[11px] text-muted-foreground">Category</dt>
                  <dd>{patient.categoryName || "—"}</dd>
                  <dt className="text-[11px] text-muted-foreground">Address</dt>
                  <dd className="break-words">{patientAddress?.id === patient.id ? (patientAddress.text ?? "—") : "Loading..."}</dd>
                </dl>
              </CardContent>
            </Card>
          ) : !prescriptionMode ? (
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="text-sm">Customer information</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-x-2 gap-y-2">
                <Field className="col-span-2 gap-1">
                  <FieldLabel htmlFor="customerName" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Customer name</FieldLabel>
                  <Input id="customerName" className="h-8" value={customer.name} maxLength={120} autoComplete="off" onChange={(e) => setCustomer((c) => ({ ...c, name: e.target.value }))} />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="customerAge" className="text-[11px]">Age (years)</FieldLabel>
                  <Input id="customerAge" className="h-8" inputMode="numeric" value={customer.age} maxLength={3} autoComplete="off" onChange={(e) => setCustomer((c) => ({ ...c, age: e.target.value.replace(/\D/g, "") }))} />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="customerSex" className="text-[11px]">Sex</FieldLabel>
                  <Select value={customer.sex || undefined} onValueChange={(v) => setCustomer((c) => ({ ...c, sex: v }))}>
                    <SelectTrigger id="customerSex" className="h-8 w-full">
                      <SelectValue placeholder="Choose" />
                    </SelectTrigger>
                    <SelectContent>
                      {SEXES.map(([value, label]) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field className="col-span-2 gap-1">
                  <FieldLabel htmlFor="customerMobile" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Mobile number</FieldLabel>
                  <Input id="customerMobile" className="h-8" inputMode="numeric" value={customer.mobile} maxLength={15} autoComplete="off" onChange={(e) => setCustomer((c) => ({ ...c, mobile: e.target.value.replace(/\D/g, "") }))} />
                </Field>
              </CardContent>
            </Card>
          ) : (
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="text-sm">Patient information</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">Find a patient to see the details here.</p>
              </CardContent>
            </Card>
          )}
          {lines.length > 0 && <Totals worked={worked} tax={tax} sticky={false} />}
        </aside>
      </div>

      <BillPaymentDialog
        open={payOpen}
        onOpenChange={(open) => !pending && setPayOpen(open)}
        title="Payment"
        description={`${patient ? `${patient.fullName} · ${patient.uhid}` : customer.name || "Counter customer"} · sale ${formatRupees(tax.payable)} (GST included). Enter what was received; anything not paid now stays on the sale.`}
        total={tax.payable}
        submitLabel="Save sale"
        allowSkip
        onSubmit={(payments) => saveSale(payments)}
      />
    </div>
  );
}

// Choose a medicine and a quantity on one line; the batches are picked earliest expiry first unless a batch is chosen.
function AddMedicine({ items, canDiscount, freeOf, onAdd }) {
  const [itemId, setItemId] = useState("");
  const [batchId, setBatchId] = useState(AUTO);
  const [quantity, setQuantity] = useState("1");
  const [dType, setDType] = useState(NONE);
  const [dValue, setDValue] = useState("");
  const [dReason, setDReason] = useState("");
  const [error, setError] = useState(null);

  const item = items.find((i) => String(i.id) === itemId) ?? null;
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
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
          <Field className="w-64 gap-1">
            <FieldLabel htmlFor="phItem" className="text-[11px]">Medicine</FieldLabel>
            <SearchableSelect
              id="phItem"
              value={itemId}
              onValueChange={(v) => {
                setItemId(v);
                setBatchId(AUTO);
              }}
              options={items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))}
              placeholder="Type to search medicines"
            />
          </Field>
          <Field className="w-16 gap-1">
            <FieldLabel htmlFor="phQty" className="text-[11px]">Qty</FieldLabel>
            <Input id="phQty" inputMode="numeric" value={quantity} maxLength={6} autoComplete="off" onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
          </Field>
          {canDiscount && (
            <>
              <Field className="w-28 gap-1">
                <FieldLabel htmlFor="phDiscountType" className="text-[11px]">Discount</FieldLabel>
                <DiscountTypeSelect id="phDiscountType" value={dType} onValueChange={setDType} className="w-full" />
              </Field>
              {dType !== NONE && (
                <>
                  <Field className="w-24 gap-1">
                    <FieldLabel htmlFor="phDiscountValue" className="text-[11px]">{dType === "PERCENT" ? "Discount (%)" : "Discount (₹)"}</FieldLabel>
                    <Input id="phDiscountValue" inputMode="decimal" value={dValue} autoComplete="off" onChange={(e) => setDValue(e.target.value)} />
                  </Field>
                  <Field className="w-48 gap-1">
                    <FieldLabel htmlFor="phDiscountReason" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Reason</FieldLabel>
                    <Input id="phDiscountReason" value={dReason} maxLength={150} autoComplete="off" onChange={(e) => setDReason(e.target.value)} />
                  </Field>
                </>
              )}
            </>
          )}
          <Button type="button" onClick={add} className="max-sm:w-full">
            <Plus />
            Add
          </Button>
        </div>
        {item && <BatchChoice item={item} batchId={batchId} onChoose={setBatchId} freeOf={freeOf} />}
        {item && (
          <p className="text-[11px] text-muted-foreground">
            {available} {UNITS[item.unit] ?? item.unit} available{earliest ? ` · earliest expiry ${earliest.expiryDate ?? "none"} · MRP ${formatRupees(earliest.mrp)} · GST ${Number(earliest.gstRate ?? 0)}% extra` : ""}.
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// The batch lines of the sale: pencil edits the quantity and discount in the row, the red bin removes the line.
function LinesTable({ lines, shortages = [], onDismissShortage, byBatch, worked, tax, capOf, canDiscount, onChange, onRemove }) {
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState({ quantity: "", dType: NONE, dValue: "", dReason: "" });
  const [error, setError] = useState(null);
  const columns = canDiscount ? 12 : 10;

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
    if (qty > capOf(batch)) return setError(`Batch ${batch.batchNo}: only ${capOf(batch)} ${UNITS[item.unit] ?? item.unit} in stock.`);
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
            <TableHead className="w-8">#</TableHead>
            <TableHead>Medicine</TableHead>
            <TableHead className="w-24">Batch</TableHead>
            <TableHead className="w-24 max-md:hidden">Expiry</TableHead>
            <TableHead className="w-16 text-right">Qty</TableHead>
            <TableHead className="w-20 text-right max-md:hidden">MRP</TableHead>
            <TableHead className="w-24 text-right">Amount</TableHead>
            {canDiscount && <TableHead className="w-36">Discount</TableHead>}
            {canDiscount && <TableHead className="w-24 text-right">Net</TableHead>}
            <TableHead className="w-14 text-right max-md:hidden">GST %</TableHead>
            <TableHead className="w-20 text-right max-md:hidden">GST amt</TableHead>
            <TableHead className="w-20" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.length === 0 && shortages.length === 0 && (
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
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">{found?.batch.batchNo}</TableCell>
                <TableCell className="tabular-nums max-md:hidden">
                  {found?.batch.expiryDate ?? "no expiry"}
                  {found?.batch.nearExpiry && <Badge variant="outline" className="ml-1 border-transparent bg-chart-3/15 text-chart-3">Near</Badge>}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? (
                    <Input aria-label="Quantity" inputMode="numeric" className="h-8 w-16 text-right" value={draft.quantity} maxLength={6} onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value.replace(/\D/g, "") }))} />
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
                          <DiscountTypeSelect value={draft.dType} onValueChange={(v) => setDraft((d) => ({ ...d, dType: v }))} className="h-8 w-24" />
                          {draft.dType !== NONE && <Input aria-label="Discount" inputMode="decimal" className="h-8 w-16" value={draft.dValue} onChange={(e) => setDraft((d) => ({ ...d, dValue: e.target.value }))} />}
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
                <TableCell className="text-right tabular-nums max-md:hidden">{Number(found?.batch.gstRate ?? 0)}%</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(fromPaise(toPaise(tax.lines[index]?.cgst ?? "0") + toPaise(tax.lines[index]?.sgst ?? "0")))}</TableCell>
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
          {shortages.map((s, i) => (
            <TableRow key={`short-${s.prescriptionId}`} className="outline outline-1 -outline-offset-1 outline-destructive" data-shortage>
              <TableCell className="tabular-nums text-muted-foreground">{lines.length + i + 1}</TableCell>
              <TableCell>
                <span className="font-medium text-destructive">{s.medicineName}</span> <Badge variant="outline" className="ml-1">Rx</Badge>
              </TableCell>
              <TableCell colSpan={2} className="text-destructive">{s.reason}</TableCell>
              <TableCell className="text-right tabular-nums text-destructive" title={`Prescribed ${s.quantity} more`}>0</TableCell>
              <TableCell colSpan={columns - 6} />
              <TableCell>
                <div className="flex justify-end">
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Dismiss ${s.medicineName}`} title="Dismiss" onClick={() => onDismissShortage?.(s.prescriptionId)}>
                    <X />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        {lines.length > 0 && !canDiscount && (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={8} className="text-right font-medium">
                Total (with GST)
              </TableCell>
              <TableCell colSpan={2} className="text-right text-base font-semibold tabular-nums">{formatRupees(tax.payable)}</TableCell>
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

// The batches of the chosen medicine as a small table: batch, quantity left, expiry and MRP in their own columns. "Automatic" (the default)
// takes the earliest expiry first; clicking a batch row sells from that batch only. Batches with nothing left cannot be chosen.
function BatchChoice({ item, batchId, onChoose, freeOf }) {
  const rows = [...item.batches].sort((a, b) => (a.expiryDate ?? "9999").localeCompare(b.expiryDate ?? "9999"));
  const pick = (value, disabled = false) => ({
    role: "radio",
    "aria-checked": batchId === value,
    "aria-disabled": disabled || undefined,
    tabIndex: disabled ? -1 : 0,
    "data-state": batchId === value ? "selected" : undefined,
    onClick: () => !disabled && onChoose(value),
    onKeyDown: (e) => {
      if (!disabled && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        onChoose(value);
      }
    },
    className: `cursor-pointer ${disabled ? "cursor-not-allowed opacity-50" : ""} data-[state=selected]:bg-primary/10`,
  });
  return (
    <div role="radiogroup" aria-label="Batch" className="rounded-lg border bg-muted/20 p-1">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Batch</TableHead>
            <TableHead className="w-24 text-right">Qty</TableHead>
            <TableHead className="w-28">Expiry</TableHead>
            <TableHead className="w-28 text-right">MRP</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow {...pick(AUTO)}>
            <TableCell colSpan={4} className="font-medium">
              Automatic <span className="font-normal text-muted-foreground">— earliest expiry first</span>
            </TableCell>
          </TableRow>
          {rows.map((b) => {
            const left = freeOf(b);
            return (
              <TableRow key={b.id} {...pick(String(b.id), left <= 0)}>
                <TableCell className="font-mono">{b.batchNo}</TableCell>
                <TableCell className="text-right tabular-nums">{left}</TableCell>
                <TableCell className="tabular-nums">
                  {b.expiryDate ?? "no expiry"} {b.nearExpiry && <Badge variant="outline" className="ml-1 border-transparent bg-chart-3/15 text-chart-3">Near expiry</Badge>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(b.mrp)}</TableCell>
              </TableRow>
            );
          })}
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={4} className="text-center text-muted-foreground">No batches in stock.</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
