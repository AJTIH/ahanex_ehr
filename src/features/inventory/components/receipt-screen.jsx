"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, PackagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { normalizeAmount } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { receiveStockAction } from "../actions/inventory-actions";
import { UNITS } from "../constants/inventory-constants";
import { lineAmount, sumAmounts } from "../rules/stock-rules";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// Checks one receipt line typed on the screen. Returns { line, error }. The server checks everything again.
function readLine(raw, item, today) {
  const quantity = Number(raw.quantity);
  if (!item) return { error: "Choose an item." };
  if (!raw.batchNo.trim()) return { error: "Enter the batch number." };
  if (!Number.isInteger(quantity) || quantity < 1) return { error: "The quantity must be a whole number, at least 1." };
  const unitCost = normalizeAmount(raw.unitCost);
  if (unitCost === null) return { error: "Enter the cost per unit, for example 12.50." };
  const mrp = normalizeAmount(raw.mrp);
  if (mrp === null) return { error: "Enter the MRP, for example 15." };
  if (item.trackExpiry && !raw.expiryDate) return { error: `${item.name} has an expiry date: enter it.` };
  if (raw.expiryDate && raw.expiryDate <= today) return { error: "That batch has expired or expires today. It cannot be received." };
  return { line: { itemId: item.id, batchNo: raw.batchNo.trim().toUpperCase(), expiryDate: raw.expiryDate || null, quantity, unitCost, mrp }, error: null };
}

const EMPTY = { itemId: "", batchNo: "", expiryDate: "", quantity: "", unitCost: "", mrp: "" };

// The purchase receipt desk: stock received from a supplier, batch by batch. Nothing is saved until "Receive stock"; the lines can be
// added, edited in the row and removed freely. The server checks every line again and posts the stock and the ledger in one transaction.
//   options: { today, suppliers, items } from receiptService.formOptions
export function ReceiptScreen({ options }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [head, setHead] = useState({ supplierId: "", supplierInvoiceNo: "", invoiceDate: options.today, notes: "" });
  const [lines, setLines] = useState([]);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const itemById = useMemo(() => new Map(options.items.map((i) => [i.id, i])), [options.items]);
  const total = sumAmounts(lines.map((l) => lineAmount(l.unitCost, l.quantity)));
  const blocker = !head.supplierId ? "Choose the supplier." : !head.supplierInvoiceNo.trim() ? "Enter the supplier's invoice number." : !head.invoiceDate ? "Enter the invoice date." : null;

  function save() {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(receiveStockAction({ ...head, notes: head.notes || null, lines }));
        notifySaved({ entity: "stock receipt", name: `${result.receiptNo} · ${formatRupees(result.totalAmount)}`, isEdit: false });
        setHead({ supplierId: "", supplierInvoiceNo: "", invoiceDate: options.today, notes: "" });
        setLines([]);
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't receive the stock", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <SavingOverlay show={pending} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Supplier invoice</CardTitle>
          <CardDescription>The stock is received against the supplier&apos;s invoice. The same invoice cannot be received twice.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field className="gap-1">
            <FieldLabel htmlFor="rcSupplier" className={`text-xs ${REQUIRED}`}>Supplier</FieldLabel>
            <Select value={head.supplierId} onValueChange={(supplierId) => setHead((h) => ({ ...h, supplierId }))}>
              <SelectTrigger id="rcSupplier" className="w-full">
                <SelectValue placeholder="Choose the supplier" />
              </SelectTrigger>
              <SelectContent>
                {options.suppliers.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcInvoice" className={`text-xs ${REQUIRED}`}>Invoice number</FieldLabel>
            <Input id="rcInvoice" value={head.supplierInvoiceNo} maxLength={40} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, supplierInvoiceNo: e.target.value }))} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcInvoiceDate" className={`text-xs ${REQUIRED}`}>Invoice date</FieldLabel>
            <Input id="rcInvoiceDate" type="date" max={options.today} value={head.invoiceDate} onChange={(e) => setHead((h) => ({ ...h, invoiceDate: e.target.value }))} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcNotes" className="text-xs">Notes</FieldLabel>
            <Input id="rcNotes" value={head.notes} maxLength={250} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, notes: e.target.value }))} />
          </Field>
        </CardContent>
      </Card>

      <AddLine options={options} itemById={itemById} lines={lines} onAdd={(line) => setLines((current) => [...current, line])} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Items received</CardTitle>
          <CardDescription>{lines.length === 0 ? "No items added yet." : `${lines.length} ${lines.length === 1 ? "line" : "lines"} on this receipt.`}</CardDescription>
        </CardHeader>
        <CardContent>
          <LinesTable
            lines={lines}
            itemById={itemById}
            today={options.today}
            total={total}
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
        <Button type="button" onClick={save} disabled={pending || !online || lines.length === 0 || Boolean(blocker)}>
          <PackagePlus />
          {pending ? "Saving..." : "Receive stock"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending || (lines.length === 0 && !head.supplierId && !head.supplierInvoiceNo && !head.notes)}
          onClick={() => {
            setHead({ supplierId: "", supplierInvoiceNo: "", invoiceDate: options.today, notes: "" });
            setLines([]);
            setSubmitError(null);
          }}
        >
          Clear
        </Button>
        {blocker && lines.length > 0 && <span className="text-sm text-muted-foreground">{blocker}</span>}
      </div>
    </div>
  );
}

function AddLine({ options, itemById, lines, onAdd }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const item = itemById.get(Number(form.itemId)) ?? null;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  function add() {
    setError(null);
    const { line, error: problem } = readLine(form, item, options.today);
    if (problem) return setError(problem);
    if (lines.some((l) => l.itemId === line.itemId && l.batchNo === line.batchNo)) return setError(`Batch ${line.batchNo} of ${item.name} is already on the receipt. Edit its row to change the quantity.`);
    onAdd(line);
    setForm(EMPTY);
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Add item</CardTitle>
        <CardDescription>One line for each batch on the invoice: batch number, expiry date, quantity, cost and MRP.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field className="gap-1 sm:col-span-2">
            <FieldLabel htmlFor="rcItem" className={`text-xs ${REQUIRED}`}>Item</FieldLabel>
            <SearchableSelect
              id="rcItem"
              value={form.itemId}
              onValueChange={(itemId) => set({ itemId, expiryDate: "" })}
              options={options.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))}
              placeholder="Type to search items"
            />
            {item && <FieldDescription className="text-xs">Counted in {UNITS[item.unit] ?? item.unit}. {item.trackExpiry ? "Needs an expiry date." : "No expiry date needed."}</FieldDescription>}
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcBatch" className={`text-xs ${REQUIRED}`}>Batch number</FieldLabel>
            <Input id="rcBatch" value={form.batchNo} maxLength={40} autoComplete="off" className="uppercase" onChange={(e) => set({ batchNo: e.target.value })} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcExpiry" className={`text-xs ${item?.trackExpiry ? REQUIRED : ""}`}>Expiry date</FieldLabel>
            <Input id="rcExpiry" type="date" min={options.today} value={form.expiryDate} onChange={(e) => set({ expiryDate: e.target.value })} />
          </Field>
        </div>
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field className="gap-1">
            <FieldLabel htmlFor="rcQty" className={`text-xs ${REQUIRED}`}>Quantity</FieldLabel>
            <Input id="rcQty" inputMode="numeric" value={form.quantity} onChange={(e) => set({ quantity: e.target.value.replace(/\D/g, "") })} maxLength={7} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcCost" className={`text-xs ${REQUIRED}`}>Cost per unit (₹)</FieldLabel>
            <Input id="rcCost" inputMode="decimal" value={form.unitCost} onChange={(e) => set({ unitCost: e.target.value })} autoComplete="off" />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rcMrp" className={`text-xs ${REQUIRED}`}>MRP (₹)</FieldLabel>
            <Input id="rcMrp" inputMode="decimal" value={form.mrp} onChange={(e) => set({ mrp: e.target.value })} autoComplete="off" />
          </Field>
          <div className="flex items-end">
            <Button type="button" onClick={add} className="max-sm:w-full">
              <Plus />
              Add item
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

// The added lines, one row each: pencil edits the row, the red bin removes it.
function LinesTable({ lines, itemById, today, total, onChange, onRemove }) {
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState(null);

  function startEdit(index) {
    const l = lines[index];
    setEditing(index);
    setDraft({ itemId: String(l.itemId), batchNo: l.batchNo, expiryDate: l.expiryDate ?? "", quantity: String(l.quantity), unitCost: l.unitCost, mrp: l.mrp });
    setError(null);
  }

  function commit(index) {
    const { line, error: problem } = readLine(draft, itemById.get(lines[index].itemId), today);
    if (problem) return setError(problem);
    if (lines.some((l, i) => i !== index && l.itemId === line.itemId && l.batchNo === line.batchNo)) return setError(`Batch ${line.batchNo} is already on the receipt.`);
    onChange(index, line);
    setEditing(null);
    setError(null);
  }

  const cell = (key, props = {}) => <Input aria-label={key} className="h-8" value={draft[key]} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} {...props} />;

  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Item</TableHead>
            <TableHead>Batch</TableHead>
            <TableHead className="max-md:hidden">Expiry</TableHead>
            <TableHead className="w-24 text-right">Qty</TableHead>
            <TableHead className="w-28 text-right">Cost</TableHead>
            <TableHead className="w-28 text-right max-md:hidden">MRP</TableHead>
            <TableHead className="w-32 text-right">Amount</TableHead>
            <TableHead className="w-24" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.length === 0 && (
            <TableRow>
              <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                No items added yet.
              </TableCell>
            </TableRow>
          )}
          {lines.map((line, index) => {
            const item = itemById.get(line.itemId);
            const isEditing = editing === index;
            return (
              <TableRow key={`${line.itemId}-${line.batchNo}`}>
                <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                <TableCell>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{item?.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{item?.code}</span>
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">{isEditing ? cell("batchNo", { className: "h-8 w-28 uppercase", maxLength: 40 }) : line.batchNo}</TableCell>
                <TableCell className="max-md:hidden">{isEditing ? cell("expiryDate", { type: "date", className: "h-8 w-36" }) : (line.expiryDate ?? <span className="text-muted-foreground">—</span>)}</TableCell>
                <TableCell className="text-right tabular-nums">{isEditing ? cell("quantity", { inputMode: "numeric", className: "h-8 w-20 text-right", onChange: (e) => setDraft((d) => ({ ...d, quantity: e.target.value.replace(/\D/g, "") })) }) : line.quantity}</TableCell>
                <TableCell className="text-right tabular-nums">{isEditing ? cell("unitCost", { inputMode: "decimal", className: "h-8 w-24 text-right" }) : formatRupees(line.unitCost)}</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{isEditing ? cell("mrp", { inputMode: "decimal", className: "h-8 w-24 text-right" }) : formatRupees(line.mrp)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatRupees(lineAmount(line.unitCost, line.quantity))}</TableCell>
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
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${item?.name}`} onClick={() => startEdit(index)}>
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${item?.name}`}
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
        {lines.length > 0 && (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={7} className="text-right font-medium">
                Total
              </TableCell>
              <TableCell className="text-right text-base font-semibold tabular-nums">{formatRupees(total)}</TableCell>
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
