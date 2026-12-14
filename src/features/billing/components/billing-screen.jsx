"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, Receipt, Trash2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { normalizeAmount } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { createBillAction, getBillForEditAction, patientAddressForBillAction } from "../actions/bill-actions";
import { computeBill, rateInRange, toPaise } from "../rules/bill-rules";
import { BillPaymentDialog } from "./bill-payment-dialog";
import { BillDiscountFields, DiscountTypeSelect, NONE, Totals, describeDiscount, readDiscount } from "./discount-parts";
import { PatientLookup } from "./patient-lookup";
import { BillsViewer } from "./bills-viewer";
import { PendingRequests } from "./pending-requests";





const ALL = "all";

// The procedure billing desk. The bill is built here (nothing is saved until "Save bill"): the lines can be added, edited in the
// row and removed freely. The server checks every rate and discount again and works out the amounts when the bill is saved.
//   options: { groups, categories, procedures, canDiscount, canTakePayments } from billService.formOptions
export function BillingScreen({ options, viewer = null }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [mode, setMode] = useState("patient"); // "patient" = by UHID, "direct" = no UHID
  const [patient, setPatient] = useState(null);
  const [walkIn, setWalkIn] = useState({ name: "", mobile: "", age: "", sex: "", address: "" });
  const [lines, setLines] = useState([]); // { procedureId, quantity, rate, discount, discountReason }
  const [billDiscount, setBillDiscount] = useState({ type: NONE, value: "", reason: "" });
  const [payOpen, setPayOpen] = useState(false);
  const [editing, setEditing] = useState(null); // { id, billNo } of the bill being edited (saving replaces it)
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

  const byId = useMemo(() => {
    const group = new Map(options.groups.map((g) => [g.id, g.name]));
    const category = new Map(options.categories.map((c) => [c.id, c.name]));
    return new Map(options.procedures.map((p) => [p.id, { ...p, groupName: group.get(p.groupId), categoryName: category.get(p.categoryId) }]));
  }, [options]);

  const billDiscountRead = readDiscount(billDiscount.type, billDiscount.value, billDiscount.reason);
  const worked = computeBill(lines, billDiscountRead.discount);
  const hasParty = mode === "patient" ? Boolean(patient) : walkIn.name.trim().length > 0 && /^\d{10,15}$/.test(walkIn.mobile);
  const needsPayment = Boolean(options.canTakePayments && toPaise(worked.total) > 0);
  const blocker = !hasParty
    ? mode === "patient"
      ? "Find the patient first."
      : "Enter the patient name and a mobile number (10 to 15 digits)."
    : billDiscountRead.error && billDiscount.type !== NONE
      ? `Bill discount: ${billDiscountRead.error}`
      : (worked.problems[0] ?? null);

  // "Add to bill" on a pending request block: the patient and the requested procedures go onto the bill (merged by procedure, quantity = days or
  // sessions). Another patient's lines are cleared first; a procedure already on the bill is left as it is.
  function usePending(group) {
    const sameParty = mode === "patient" && patient?.id === group.patientId;
    let next = sameParty ? lines : [];
    const skipped = [];
    for (const r of group.requests) {
      const procedure = byId.get(r.procedureId);
      if (!procedure) {
        skipped.push(r.procedureName);
        continue;
      }
      const qty = Math.min(Math.max(r.sessions ?? 1, 1), 99);
      const existing = next.find((l) => l.procedureId === r.procedureId);
      if (existing && !(existing.requestIds ?? []).length) {
        skipped.push(`${r.procedureName} (already on the bill)`);
        continue;
      }
      if (existing) next = next.map((l) => (l === existing ? { ...l, quantity: Math.min(l.quantity + qty, 99), requestIds: [...l.requestIds, r.id] } : l));
      else next = [...next, { procedureId: r.procedureId, quantity: qty, rate: procedure.rate, discount: null, discountReason: null, requestIds: [r.id] }];
    }
    setMode("patient");
    setPatient({ id: group.patientId, uhid: group.uhid, fullName: group.patientName, mobileNo: "" });
    setLines(next);
    setSubmitError(null);
    if (skipped.length) notifyError("Some requests were not added", skipped.join(", "));
  }
  const usedIds = new Set(lines.flatMap((l) => l.requestIds ?? []));

  // Pencil on a saved bill: its patient, lines and discounts come back onto the screen; saving cancels it and issues a new bill.
  async function editBill(row) {
    try {
      const b = await unwrapAction(getBillForEditAction(row.id));
      if (b.patient) {
        setMode("patient");
        setPatient(b.patient);
        setWalkIn({ name: "", mobile: "", age: "", sex: "", address: "" });
      } else {
        setMode("direct");
        setPatient(null);
        setWalkIn(b.walkIn);
      }
      setLines(b.lines);
      setBillDiscount(b.billDiscount ? { type: b.billDiscount.type, value: b.billDiscount.value, reason: b.billDiscount.reason } : { type: NONE, value: "", reason: "" });
      setEditing({ id: b.id, billNo: b.billNo });
      setSubmitError(null);
    } catch (error) {
      notifyError("Couldn't open the bill to edit", error?.message ?? "Try again.");
    }
  }

  function resetAll() {
    setEditing(null);
    setPatient(null);
    setWalkIn({ name: "", mobile: "", age: "", sex: "", address: "" });
    setLines([]);
    setBillDiscount({ type: NONE, value: "", reason: "" });
    setSubmitError(null);
  }

  async function saveBill(payments) {
    const result = await unwrapAction(
      createBillAction({
        patientId: mode === "patient" ? patient?.id : null,
        walkInName: mode === "direct" ? walkIn.name : null,
        walkInMobile: mode === "direct" ? walkIn.mobile : null,
        walkInAge: mode === "direct" ? walkIn.age : null,
        walkInSex: mode === "direct" ? walkIn.sex : null,
        walkInAddress: mode === "direct" ? walkIn.address : null,
        lines: lines.map((l) => ({ procedureId: l.procedureId, quantity: l.quantity, rate: l.rate, discount: l.discount, discountReason: l.discountReason, requestIds: l.requestIds ?? [] })),
        discount: billDiscountRead.discount,
        discountReason: billDiscountRead.discount ? billDiscountRead.reason : null,
        payments,
        replacesBillId: editing?.id ?? null,
      }),
    );
    notifySaved({ entity: "bill", name: `${result.billNo} · ${formatRupees(result.totalAmount)}${toPaise(result.balance) > 0 ? ` · balance ${formatRupees(result.balance)}` : ""}${result.replaced ? ` · replaces ${result.replaced.billNo} (credit note ${result.replaced.creditNoteNo})` : ""}`, isEdit: Boolean(result.replaced) });
    resetAll();
    router.refresh(); // today's bills list
  }

  function onSave() {
    setSubmitError(null);
    if (needsPayment) {
      setPayOpen(true); // the payment is asked for in a dialog before anything is saved
      return;
    }
    startTransition(async () => {
      try {
        await saveBill([]);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save bill", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      <header className="flex items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Procedure billing</h1>
        <div className="flex items-center gap-2">
          {viewer && <BillsViewer today={viewer.today} rights={viewer.rights} onEdit={options.canEditBills ? editBill : undefined} />}
          <PendingRequests pending={options.pending ?? []} usedIds={usedIds} onUse={usePending} canPrint={Boolean(options.canPrint)} />
        </div>
      </header>

      {editing && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-chart-3/40 bg-chart-3/10 px-3 py-1.5">
          <span>Editing bill <span className="font-mono">{editing.billNo}</span>. Saving cancels it (with a credit note) and issues a new bill.</span>
          <Button type="button" variant="ghost" size="sm" className="ml-auto h-6" onClick={resetAll} disabled={pending}>Stop editing</Button>
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
      <div className="flex min-w-0 flex-col gap-3">

      <div>
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Patient</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-start gap-3">
            <Tabs
              value={mode}
              onValueChange={(value) => {
                setMode(value);
                setSubmitError(null);
              }}
            >
              <TabsList className="h-8">
                <TabsTrigger value="patient">With patient number</TabsTrigger>
                <TabsTrigger value="direct">Direct billing</TabsTrigger>
              </TabsList>
            </Tabs>
            {mode === "patient" && (
              <div className="min-w-64 flex-1">
                <PatientLookup selected={patient} onSelect={setPatient} onClear={() => setPatient(null)} />
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <AddProcedure options={options} lines={lines} onAdd={(line) => setLines((current) => [...current, line])} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Bill</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <LinesTable
            lines={lines}
            byId={byId}
            worked={worked}
            canDiscount={options.canDiscount}
            onChange={(index, next) => setLines((current) => current.map((l, i) => (i === index ? next : l)))}
            onRemove={(index) => setLines((current) => current.filter((_, i) => i !== index))}
          />
          {lines.length > 0 && <BillDiscountFields canDiscount={options.canDiscount} billDiscount={billDiscount} onBillDiscount={setBillDiscount} error={billDiscount.type !== NONE ? billDiscountRead.error : null} />}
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
        <Button type="button" onClick={onSave} disabled={pending || !online || lines.length === 0 || Boolean(blocker)}>
          <Receipt />
          {pending ? "Saving..." : editing ? (needsPayment ? "Save changes and take payment" : "Save changes") : needsPayment ? "Save and take payment" : "Save bill"}
        </Button>
        <Button type="button" variant="outline" onClick={resetAll} disabled={pending || (lines.length === 0 && !patient && !walkIn.name && !walkIn.mobile)}>
          Clear
        </Button>
        {blocker && lines.length > 0 && <span className="text-sm text-muted-foreground">{blocker}</span>}
      </div>

      <BillPaymentDialog
        open={payOpen}
        onOpenChange={(open) => !pending && setPayOpen(open)}
        title="Payment"
        description={`${mode === "patient" ? `${patient?.fullName ?? ""} · ${patient?.uhid ?? ""}` : walkIn.name} · bill ${formatRupees(worked.total)}. Enter what was received; anything not paid now stays on the bill.`}
        total={worked.total}
        submitLabel="Save bill"
        allowSkip
        onSubmit={(payments) => saveBill(payments)}
      />
      </div>
      <aside>
        {mode === "direct" ? (
          <Card size="sm" className="lg:sticky lg:top-3">
            <CardHeader className="border-b">
              <CardTitle className="text-sm">Patient information</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-2 gap-y-2">
              <Field className="col-span-2 gap-1">
                <FieldLabel htmlFor="walkInName" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Patient name</FieldLabel>
                <Input id="walkInName" className="h-8" value={walkIn.name} maxLength={120} autoComplete="off" onChange={(e) => setWalkIn((w) => ({ ...w, name: e.target.value }))} />
              </Field>
              <Field className="col-span-2 gap-1">
                <FieldLabel htmlFor="walkInMobile" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Mobile number</FieldLabel>
                <Input id="walkInMobile" className="h-8" inputMode="numeric" value={walkIn.mobile} maxLength={15} autoComplete="off" onChange={(e) => setWalkIn((w) => ({ ...w, mobile: e.target.value.replace(/\D/g, "") }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="walkInAge" className="text-[11px]">Age (years)</FieldLabel>
                <Input id="walkInAge" className="h-8" inputMode="numeric" value={walkIn.age} maxLength={3} autoComplete="off" onChange={(e) => setWalkIn((w) => ({ ...w, age: e.target.value.replace(/\D/g, "") }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="walkInSex" className="text-[11px]">Sex</FieldLabel>
                <Select value={walkIn.sex} onValueChange={(value) => setWalkIn((w) => ({ ...w, sex: value }))}>
                  <SelectTrigger id="walkInSex" className="w-full">
                    <SelectValue placeholder="Select" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MALE">Male</SelectItem>
                    <SelectItem value="FEMALE">Female</SelectItem>
                    <SelectItem value="OTHER">Other</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field className="col-span-2 gap-1">
                <FieldLabel htmlFor="walkInAddress" className="text-[11px]">Address</FieldLabel>
                <Input id="walkInAddress" className="h-8" value={walkIn.address} maxLength={255} autoComplete="off" onChange={(e) => setWalkIn((w) => ({ ...w, address: e.target.value }))} />
              </Field>
            </CardContent>
          </Card>
        ) : (
          <Card size="sm" className="lg:sticky lg:top-3">
            <CardHeader className="border-b">
              <CardTitle className="text-sm">Patient information</CardTitle>
            </CardHeader>
            <CardContent>
              {patient ? (
                <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 text-xs">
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
              ) : (
                <p className="text-xs text-muted-foreground">Find a patient to see the details here.</p>
              )}
            </CardContent>
          </Card>
        )}
        {lines.length > 0 && (
          <div className="mt-3">
            <Totals worked={worked} />
          </div>
        )}
      </aside>
      </div>
    </div>
  );
}


// Group and category narrow the procedure list; choosing a procedure fills the standard rate, which can be changed within min to max.
// A line discount (percent or amount, with a reason) is offered to users who hold the discount right.
function AddProcedure({ options, lines, onAdd }) {
  const [groupId, setGroupId] = useState(ALL);
  const [categoryId, setCategoryId] = useState(ALL);
  const [procedureId, setProcedureId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [rate, setRate] = useState("");
  const [dType, setDType] = useState(NONE);
  const [dValue, setDValue] = useState("");
  const [dReason, setDReason] = useState("");
  const [error, setError] = useState(null);

  const procedure = options.procedures.find((p) => String(p.id) === procedureId) ?? null;
  const shownGroupId = procedure ? String(procedure.groupId) : groupId;
  const categories = useMemo(() => options.categories.filter((c) => shownGroupId === ALL || String(c.groupId) === shownGroupId), [options.categories, shownGroupId]);
  const procedures = useMemo(
    () => options.procedures.filter((p) => (groupId === ALL || String(p.groupId) === groupId) && (categoryId === ALL || String(p.categoryId) === categoryId)),
    [options.procedures, groupId, categoryId],
  );

  function chooseProcedure(value) {
    setProcedureId(value);
    setError(null);
    const next = options.procedures.find((p) => String(p.id) === value);
    setRate(next ? next.rate : "");
  }

  function add() {
    setError(null);
    if (!procedure) return setError("Choose a procedure.");
    if (lines.some((l) => l.procedureId === procedure.id)) return setError(`${procedure.name} is already on the bill. Edit its row to change the quantity.`);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return setError("The quantity must be a whole number from 1 to 99.");
    const normalized = normalizeAmount(rate);
    if (normalized === null) return setError("Enter the rate, for example 250 or 250.50.");
    if (!rateInRange(normalized, procedure.minAmount, procedure.maxAmount)) {
      return setError(`The rate must be between ${formatRupees(procedure.minAmount)} and ${formatRupees(procedure.maxAmount)}.`);
    }
    const read = readDiscount(dType, dValue, dReason);
    if (read.error) return setError(read.error);
    if (read.discount && computeBill([{ rate: normalized, quantity: qty, discount: read.discount }]).problems.length > 0) return setError("The discount is more than the amount.");
    onAdd({ procedureId: procedure.id, quantity: qty, rate: normalized, discount: read.discount, discountReason: read.reason });
    setProcedureId("");
    setQuantity("1");
    setRate("");
    setDType(NONE);
    setDValue("");
    setDReason("");
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Add procedure</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
          <Field className="w-36 gap-1">
            <FieldLabel htmlFor="billGroup" className="text-[11px]">Group</FieldLabel>
            <Select
              value={procedure ? String(procedure.groupId) : groupId}
              onValueChange={(value) => {
                setGroupId(value);
                setCategoryId(ALL);
                setProcedureId("");
                setRate("");
              }}
            >
              <SelectTrigger id="billGroup" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All groups</SelectItem>
                {options.groups.map((g) => (
                  <SelectItem key={g.id} value={String(g.id)}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="w-36 gap-1">
            <FieldLabel htmlFor="billCategory" className="text-[11px]">Category</FieldLabel>
            <Select
              value={procedure ? String(procedure.categoryId) : categoryId}
              onValueChange={(value) => {
                setCategoryId(value);
                setProcedureId("");
                setRate("");
              }}
            >
              <SelectTrigger id="billCategory" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="w-64 gap-1">
            <FieldLabel htmlFor="billProcedure" className="text-[11px]">Procedure</FieldLabel>
            <SearchableSelect
              id="billProcedure"
              value={procedureId}
              onValueChange={chooseProcedure}
              options={procedures.map((p) => ({ value: String(p.id), label: `${p.name} (${p.code})` }))}
              placeholder="Type to search procedures"
            />
          </Field>
          <Field className="w-16 gap-1">
            <FieldLabel htmlFor="billQuantity" className="text-[11px]">Qty</FieldLabel>
            <Input id="billQuantity" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} maxLength={2} />
          </Field>
          <Field className="w-24 gap-1">
            <FieldLabel htmlFor="billRate" className="text-[11px]">Rate (₹)</FieldLabel>
            <Input id="billRate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!procedure} autoComplete="off" />
          </Field>
          {options.canDiscount && (
            <>
              <Field className="w-28 gap-1">
                <FieldLabel htmlFor="billLineDiscountType" className="text-[11px]">Discount</FieldLabel>
                <DiscountTypeSelect id="billLineDiscountType" value={dType} onValueChange={setDType} className="w-full" />
              </Field>
              {dType !== NONE && (
                <>
                  <Field className="w-24 gap-1">
                    <FieldLabel htmlFor="billLineDiscountValue" className="text-[11px]">{dType === "PERCENT" ? "Discount (%)" : "Discount (₹)"}</FieldLabel>
                    <Input id="billLineDiscountValue" inputMode="decimal" value={dValue} onChange={(e) => setDValue(e.target.value)} autoComplete="off" />
                  </Field>
                  <Field className="w-48 gap-1">
                    <FieldLabel htmlFor="billLineDiscountReason" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Reason</FieldLabel>
                    <Input id="billLineDiscountReason" value={dReason} maxLength={150} onChange={(e) => setDReason(e.target.value)} autoComplete="off" />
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
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// The added procedures, one row each: pencil edits quantity, rate and discount in the row, the red bin removes the row.
function LinesTable({ lines, byId, worked, canDiscount, onChange, onRemove }) {
  const [editing, setEditing] = useState(null); // index of the row being edited
  const [draft, setDraft] = useState({ quantity: "", rate: "", dType: NONE, dValue: "", dReason: "" });
  const [error, setError] = useState(null);
  const columns = canDiscount ? 9 : 7;

  function startEdit(index) {
    const line = lines[index];
    setEditing(index);
    setDraft({ quantity: String(line.quantity), rate: line.rate, dType: line.discount?.type ?? NONE, dValue: line.discount?.value ?? "", dReason: line.discountReason ?? "" });
    setError(null);
  }

  function commit(index) {
    const procedure = byId.get(lines[index].procedureId);
    const qty = Number(draft.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return setError("The quantity must be a whole number from 1 to 99.");
    const normalized = normalizeAmount(draft.rate);
    if (normalized === null) return setError("Enter the rate, for example 250 or 250.50.");
    if (procedure && !rateInRange(normalized, procedure.minAmount, procedure.maxAmount)) {
      return setError(`${procedure.name}: the rate must be between ${formatRupees(procedure.minAmount)} and ${formatRupees(procedure.maxAmount)}.`);
    }
    const read = readDiscount(draft.dType, draft.dValue, draft.dReason);
    if (read.error) return setError(read.error);
    if (read.discount && computeBill([{ rate: normalized, quantity: qty, discount: read.discount }]).problems.length > 0) return setError("The discount is more than the amount.");
    onChange(index, { ...lines[index], quantity: qty, rate: normalized, discount: read.discount, discountReason: read.reason });
    setEditing(null);
    setError(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Procedure</TableHead>
            <TableHead className="max-md:hidden">Group / category</TableHead>
            <TableHead className="w-24 text-right">Qty</TableHead>
            <TableHead className="w-32 text-right">Rate</TableHead>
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
                No procedures added yet.
              </TableCell>
            </TableRow>
          )}
          {lines.map((line, index) => {
            const procedure = byId.get(line.procedureId);
            const isEditing = editing === index;
            const w = worked.lines[index];
            return (
              <TableRow key={line.procedureId}>
                <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                <TableCell>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{procedure?.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{procedure?.code}</span>
                  </div>
                </TableCell>
                <TableCell className="max-md:hidden text-muted-foreground">{procedure ? `${procedure.groupName} / ${procedure.categoryName}` : ""}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? (
                    <Input aria-label="Quantity" inputMode="numeric" className="h-8 w-20 text-right" value={draft.quantity} maxLength={2} onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value.replace(/\D/g, "") }))} />
                  ) : (
                    line.quantity
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? (
                    <Input aria-label="Rate" inputMode="decimal" className="h-8 w-28 text-right" value={draft.rate} onChange={(e) => setDraft((d) => ({ ...d, rate: e.target.value }))} />
                  ) : (
                    formatRupees(line.rate)
                  )}
                </TableCell>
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
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${procedure?.name}`} onClick={() => startEdit(index)}>
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${procedure?.name}`}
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

