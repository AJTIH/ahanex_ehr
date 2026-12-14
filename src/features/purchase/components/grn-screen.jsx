"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PackagePlus, Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWithAction } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { sameGstRate } from "@/features/gst-rate/rules/gst-rate-rules";
import { receiveGoodsAction } from "../actions/purchase-actions";
import { paths } from "../constants/purchase-constants";
import { allowanceFor, duplicateBatchUids, receiptLines, rowFigures, rowIssues } from "../rules/grn-form-rules";
import { documentTotals, supplyType } from "../rules/purchase-rules";
import { GrnLinesTable } from "./grn-lines-table";
import { ItemLookup } from "./item-lookup";
import { PendingOrders } from "./pending-orders";
import { PoTotals, money } from "./po-totals";
import { SupplierLookup } from "./supplier-lookup";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const MISSING_STATE = "The state cannot be worked out: set the clinic's state in Settings and the supplier's state on the supplier, then reload. The goods cannot be received until then.";

// The GST rate a new line starts with: the item's default when it is in force, else none (the user must choose: it is required).
const startingRate = (gstRates, item) => (item?.defaultGstRate ? (gstRates.find((r) => sameGstRate(r, item.defaultGstRate)) ?? "") : "");

// The goods receipt desk (the same layout as the procedure billing desk). Two ways in:
//   * against a purchase order: pick one in "Pending purchase orders"; the supplier and store are the order's (shown, not changeable) and every
//     line with something still to receive comes in with that quantity. The quantity cannot pass what is still to receive; free quantity is
//     separate (stock in on top, not billed, not counted against the order).
//   * direct: choose the supplier and store, add items.
// Nothing is saved until "Receive stock" and the confirm. The server checks everything again; the figures here are the server's own functions.
//   options: goodsReceiptService.formOptions { today, clinicStateCode, suppliers, stores, items, gstRates, openOrders }
//   initialOrder: goodsReceiptService.orderForReceipt { po, lines: [{ id, itemId, itemName, itemCode, unit, hsnCode, orderedQuantity, receivedQuantity, outstanding, unitCost, discountPercent, gstRate }] } or null
export function GrnScreen({ options, initialOrder = null, canPrint = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const order = initialOrder;
  const uidCounter = useRef(0);
  const nextUid = () => `r${++uidCounter.current}`;
  const defaultStore = options.stores.find((s) => s.isDefault) ?? options.stores[0] ?? null;

  const [head, setHead] = useState({
    supplierId: order ? String(order.po.supplierId) : "",
    departmentId: order ? String(order.po.departmentId) : defaultStore ? String(defaultStore.id) : "",
    supplierInvoiceNo: "",
    invoiceDate: options.today,
    notes: "",
  });
  const [rows, setRows] = useState(() =>
    (order?.lines ?? [])
      .filter((l) => l.outstanding > 0)
      .map((l) => ({ uid: `p${l.id}`, itemId: l.itemId, poLineId: l.id, batchNo: "", expiryDate: "", mrp: "", quantity: String(l.outstanding), freeQuantity: "", unitCost: l.unitCost, discountPercent: l.discountPercent, gstRate: l.gstRate })),
  );
  const [requestId, setRequestId] = useState(() => crypto.randomUUID()); // one per attempt: kept when a try fails, so a retry never makes two receipts
  const [attempted, setAttempted] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [done, setDone] = useState(false); // saved: Receive stays off until the page has moved on
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const itemsById = useMemo(() => {
    const map = new Map(options.items.map((i) => [i.id, i]));
    for (const l of order?.lines ?? []) if (!map.has(l.itemId)) map.set(l.itemId, { id: l.itemId, name: l.itemName, code: l.itemCode, unit: l.unit, hsnCode: l.hsnCode, trackExpiry: false });
    return map;
  }, [options.items, order]);

  const poLines = useMemo(() => new Map((order?.lines ?? []).map((l) => [l.id, { orderedQuantity: l.orderedQuantity, receivedQuantity: l.receivedQuantity, outstanding: l.outstanding }])), [order]);
  const outstandingByPoLine = useMemo(() => new Map([...poLines].map(([id, l]) => [id, l.outstanding])), [poLines]);

  const supplier = options.suppliers.find((s) => String(s.id) === head.supplierId) ?? (order ? { id: order.po.supplierId, name: order.po.supplierName, code: order.po.supplierCode, gstin: order.po.supplierGstin, stateCode: order.po.supplierStateCode } : null);
  const supply = supplier ? supplyType(supplier.stateCode, options.clinicStateCode) : null;
  const stateMissing = Boolean(supplier) && supply === null;
  const missingState = `${MISSING_STATE} ${!options.clinicStateCode ? "Missing: the clinic's state (Settings → Campus)." : "Missing: this supplier's state."}`;

  const figures = rows.map((r) => rowFigures(r, supply));
  const totals = documentTotals(figures);

  const duplicates = useMemo(() => duplicateBatchUids(rows), [rows]);
  const issues = useMemo(() => {
    const map = new Map();
    for (const r of rows) {
      const found = rowIssues(r, itemsById.get(r.itemId), { today: options.today, outstandingByPoLine, rows, duplicates });
      if (Object.keys(found).length > 0) map.set(r.uid, found);
    }
    return map;
  }, [rows, itemsById, options.today, outstandingByPoLine, duplicates]);
  const duplicateNames = [...new Set(rows.filter((r) => duplicates.has(r.uid)).map((r) => `${itemsById.get(r.itemId)?.name} batch ${String(r.batchNo).trim().toUpperCase()}`))];

  const blocker = !supplier
    ? "Choose the supplier."
    : stateMissing
      ? missingState
      : !head.departmentId
        ? "Choose the receiving store."
        : !head.supplierInvoiceNo.trim()
          ? "Enter the supplier's invoice number."
          : !head.invoiceDate
            ? "Enter the invoice date."
            : head.invoiceDate > options.today
              ? "The invoice date cannot be in the future."
              : null;
  const cannotStart = pending || done || !online || rows.length === 0 || Boolean(blocker);

  function changeRow(uid, patch) {
    setRows((current) => {
      const row = current.find((r) => r.uid === uid);
      const next = { ...row, ...patch };
      if (patch.quantity !== undefined && row.poLineId != null && patch.quantity !== "") {
        // Capped at what is still to receive on the order line, less the other batches of the same line (the server is the authority).
        const allowance = allowanceFor(row, current, outstandingByPoLine);
        if (Number(patch.quantity) > allowance) next.quantity = allowance > 0 ? String(allowance) : "";
      }
      return current.map((r) => (r.uid === uid ? next : r));
    });
    setSubmitError(null);
  }

  function splitRow(uid) {
    setRows((current) => {
      const at = current.findIndex((r) => r.uid === uid);
      const row = current[at];
      const copy = { ...row, uid: nextUid(), batchNo: "", expiryDate: "", quantity: "", freeQuantity: "" };
      return [...current.slice(0, at + 1), copy, ...current.slice(at + 1)];
    });
  }

  function start() {
    setAttempted(true);
    if (issues.size > 0 || cannotStart) return; // the errors are shown under the rows
    setConfirmOpen(true);
  }

  function submit() {
    setSubmitError(null);
    startTransition(async () => {
      const data = {
        receiptType: order ? "PO" : "DIRECT",
        poId: order ? order.po.id : null,
        supplierId: Number(head.supplierId),
        departmentId: head.departmentId ? Number(head.departmentId) : null,
        supplierInvoiceNo: head.supplierInvoiceNo.trim(),
        invoiceDate: head.invoiceDate,
        notes: head.notes.trim() || null,
        lines: receiptLines(rows),
        requestId,
      };
      try {
        const result = await unwrapAction(receiveGoodsAction(data));
        setRequestId(crypto.randomUUID());
        setDone(true);
        setConfirmOpen(false);
        notifyWithAction({
          title: "Stock received",
          description: `${result.receiptNo} · ${money(result.totalAmount)}${result.poStatus ? ` · order ${result.poStatus === "CLOSED" ? "fully received" : "partly received"}` : ""}`,
          actionLabel: "Print",
          onAction: canPrint ? () => router.push(`${paths.receipts}/${result.id}/print`) : undefined,
        });
        router.push(`${paths.receipts}/${result.id}`);
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setConfirmOpen(false);
        setSubmitError(message);
        notifyError("Couldn't receive the stock", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{order ? `Receive goods against ${order.po.poNo}` : "Receive goods"}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <PendingOrders orders={options.openOrders} currentPoId={order?.po.id ?? null} />
          {order && (
            <Button asChild variant="outline">
              <Link href={paths.newReceipt}>Receive directly instead</Link>
            </Button>
          )}
        </div>
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>{order ? `Purchase order ${order.po.poNo}` : "Direct receipt"}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="grnSupplier" className={`text-[11px] ${REQUIRED}`}>Supplier</FieldLabel>
                <SupplierLookup id="grnSupplier" suppliers={options.suppliers} value={head.supplierId} disabled={Boolean(order)} onValueChange={(value) => { setHead((h) => ({ ...h, supplierId: value })); setSubmitError(null); }} />
              </Field>
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="grnStore" className={`text-[11px] ${REQUIRED}`}>Receiving store</FieldLabel>
                <Select value={head.departmentId} disabled={Boolean(order)} onValueChange={(value) => setHead((h) => ({ ...h, departmentId: value }))}>
                  <SelectTrigger id="grnStore" className="w-full">
                    <SelectValue placeholder="Choose the store" />
                  </SelectTrigger>
                  <SelectContent>
                    {(options.stores.some((s) => String(s.id) === head.departmentId) || !order ? options.stores : [{ id: order.po.departmentId, name: order.po.departmentName }, ...options.stores]).map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {order && <span className="text-[11px] text-muted-foreground">The goods of a purchase order go into the order&apos;s own store.</span>}
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="grnInvoiceNo" className={`text-[11px] ${REQUIRED}`}>Supplier invoice no.</FieldLabel>
                <Input id="grnInvoiceNo" value={head.supplierInvoiceNo} maxLength={40} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, supplierInvoiceNo: e.target.value }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="grnInvoiceDate" className={`text-[11px] ${REQUIRED}`}>Invoice date</FieldLabel>
                <Input id="grnInvoiceDate" type="date" max={options.today} value={head.invoiceDate} onChange={(e) => setHead((h) => ({ ...h, invoiceDate: e.target.value }))} />
              </Field>
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="grnNotes" className="text-[11px]">Notes</FieldLabel>
                <Input id="grnNotes" value={head.notes} maxLength={250} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, notes: e.target.value }))} />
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

          {!order && <AddItem options={options} onAdd={(row) => setRows((current) => [...current, { ...row, uid: nextUid() }])} />}

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Items received</CardTitle>
              <span className="ml-auto text-[11px] text-muted-foreground">One row for each batch on the invoice.</span>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 overflow-x-auto">
              <GrnLinesTable
                rows={rows}
                figures={figures}
                itemsById={itemsById}
                supply={supply}
                gstRates={options.gstRates}
                poLines={poLines}
                issues={attempted ? issues : null}
                today={options.today}
                onChange={changeRow}
                onSplit={splitRow}
                onRemove={(uid) => setRows((current) => current.filter((r) => r.uid !== uid))}
              />
              {duplicateNames.length > 0 && (
                <p role="alert" className="text-sm text-destructive">
                  The same item and batch is on the receipt twice: {duplicateNames.join("; ")}. Add the quantities together into one row, or use another batch number.
                </p>
              )}
            </CardContent>
          </Card>

          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          {attempted && issues.size > 0 && (
            <p role="alert" className="text-sm text-destructive">
              Fix the highlighted rows, then receive again.
            </p>
          )}
          {!online && (
            <p role="status" className="text-sm text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
            <Button type="button" onClick={start} disabled={cannotStart}>
              <PackagePlus />
              {pending ? "Saving..." : "Receive stock"}
            </Button>
            {blocker && rows.length > 0 && !stateMissing && <span className="text-sm text-muted-foreground">{blocker}</span>}
          </div>
        </div>
        <aside>
          <PoTotals totals={totals} supply={supply} />
        </aside>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !pending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Receive this stock?</AlertDialogTitle>
            <AlertDialogDescription>
              {rows.length} {rows.length === 1 ? "line" : "lines"}, total {money(totals.totalAmount)}
              {supplier ? ` from ${supplier.name}` : ""}, invoice {head.supplierInvoiceNo.trim()}. Stock goes up now and the receipt cannot be edited or deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>Not yet</AlertDialogCancel>
            <AlertDialogAction type="button" disabled={pending || done} onClick={(event) => { event.preventDefault(); submit(); }}>
              Receive stock
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// A direct receipt: choose an item and add it; its row is then filled in (batch, expiry, MRP, quantity, free quantity, rate, GST) in the table.
function AddItem({ options, onAdd }) {
  const [itemId, setItemId] = useState("");
  const [error, setError] = useState(null);
  const item = options.items.find((i) => String(i.id) === itemId) ?? null;

  function add() {
    setError(null);
    if (!item) return setError("Choose an item.");
    onAdd({ itemId: item.id, poLineId: null, batchNo: "", expiryDate: "", mrp: "", quantity: "", freeQuantity: "", unitCost: item.lastCost ?? "", discountPercent: "0", gstRate: startingRate(options.gstRates, item) });
    setItemId("");
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Add item</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <Field className="w-72 gap-1">
            <FieldLabel htmlFor="grnItem" className="text-[11px]">Item</FieldLabel>
            <ItemLookup id="grnItem" items={options.items} value={itemId} onValueChange={(value) => { setItemId(value); setError(null); }} />
          </Field>
          <Button type="button" onClick={add} className="mt-5 max-sm:w-full">
            <Plus />
            Add
          </Button>
        </div>
        {item?.trackExpiry && <p className="text-[11px] text-muted-foreground">This item needs an expiry date on every batch.</p>}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
