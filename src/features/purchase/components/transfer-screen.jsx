"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWithAction } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { saveStockTransferAction } from "../actions/purchase-actions";
import { paths } from "../constants/purchase-constants";
import { canTransfer } from "../rules/transfer-rules";
import { TransferLinesTable } from "./transfer-lines-table";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const NONE = "none";
// The store's batch list is cut at 1000 rows by the server (expired ones are removed after), so a list this long may be incomplete.

// The stock transfer desk (the same layout as the procedure billing desk): choose the store to send from (that loads what it holds), the store
// to send to, the date and the reason, add batches and say how many units of each move. Nothing is saved until "Save transfer" and the confirm.
// The server checks everything again (expiry, on hand, both stores).
//   options: stockTransferService.formOptions { today, stores: [{ id, code, name }], batches: [{ batchId, itemName, itemCode, unit, batchNo, expiryDate, qtyOnHand }], truncated }
//   fromDepartmentId: the source store the page loaded the batches for (null until one is chosen)
export function TransferScreen({ options, fromDepartmentId = null, canPrint = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [toId, setToId] = useState(NONE);
  const [head, setHead] = useState({ transferDate: options.today, reason: "" });
  const [lines, setLines] = useState([]); // [{ batchId, quantity (typed text) }] in the order added
  const [requestId, setRequestId] = useState(() => crypto.randomUUID()); // one per attempt: kept when a try fails, so a retry never makes two transfers
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [done, setDone] = useState(false); // saved: Save stays off until the page has moved on
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const byBatch = useMemo(() => new Map(options.batches.map((b) => [b.batchId, b])), [options.batches]);
  const rows = useMemo(() => lines.map((l) => ({ batch: byBatch.get(l.batchId), quantity: l.quantity })).filter((r) => r.batch), [lines, byBatch]);
  const from = options.stores.find((s) => s.id === fromDepartmentId) ?? null;
  const to = options.stores.find((s) => String(s.id) === toId) ?? null;
  const toOptions = options.stores.filter((s) => s.id !== fromDepartmentId).map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }));
  const fromOptions = options.stores.map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }));
  const units = rows.reduce((t, r) => t + (Number(r.quantity) || 0), 0);

  const reason = head.reason.trim();
  const rowProblem = rows.find((r) => canTransfer({ onHand: r.batch.qtyOnHand, quantity: r.quantity, expired: false, sameStore: false }));
  const blocker = !from
    ? "Choose the store to send from."
    : !to
      ? "Choose the store to send to."
      : rows.length === 0
        ? "Add at least one batch to transfer."
        : rowProblem
          ? "Enter a quantity of at least 1 on every line."
          : !head.transferDate
            ? "Enter the transfer date."
            : head.transferDate > options.today
              ? "The transfer date cannot be in the future."
              : null;
  const cannotSave = pending || done || !online || Boolean(blocker);

  function chooseFrom(value) {
    if (value === NONE || value === String(fromDepartmentId)) return;
    // The page loads that store's batches (formOptions takes the source store); the lines of the old store are dropped with the desk.
    router.push(`${paths.newTransfer}?from=${value}`);
  }

  // Adding a batch already on the list adds the units to its line (never a second line), up to what the store holds.
  function addBatch(batchId, amount) {
    const batch = byBatch.get(batchId);
    if (!batch || !(amount > 0)) return;
    setLines((current) => {
      const at = current.findIndex((l) => l.batchId === batchId);
      if (at === -1) return [...current, { batchId, quantity: String(Math.min(amount, batch.qtyOnHand)) }];
      const next = [...current];
      next[at] = { ...next[at], quantity: String(Math.min((Number(next[at].quantity) || 0) + amount, batch.qtyOnHand)) };
      return next;
    });
    setSubmitError(null);
  }

  function changeQuantity(batchId, text) {
    const batch = byBatch.get(batchId);
    // Capped at what the source store holds (the server is the authority).
    const capped = text !== "" && Number(text) > batch.qtyOnHand ? String(batch.qtyOnHand) : text;
    setLines((current) => current.map((l) => (l.batchId === batchId ? { ...l, quantity: capped } : l)));
    setSubmitError(null);
  }

  function removeLine(batchId) {
    setLines((current) => current.filter((l) => l.batchId !== batchId));
  }

  function submit() {
    setSubmitError(null);
    startTransition(async () => {
      const data = {
        fromDepartmentId: from.id,
        toDepartmentId: to.id,
        transferDate: head.transferDate,
        reason: reason || null,
        lines: rows.map((r) => ({ batchId: r.batch.batchId, quantity: Number(r.quantity) })),
        requestId,
      };
      try {
        const result = await unwrapAction(saveStockTransferAction(data));
        setRequestId(crypto.randomUUID());
        setDone(true);
        setConfirmOpen(false);
        notifyWithAction({
          title: "Stock transferred",
          description: `${result.transferNo} · ${result.lineCount} ${result.lineCount === 1 ? "line" : "lines"}`,
          actionLabel: "Print",
          onAction: canPrint ? () => router.push(paths.transferPrint(result.id)) : undefined,
        });
        router.push(paths.transferView(result.id));
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setConfirmOpen(false);
        setSubmitError(message);
        notifyError("Couldn't save the transfer", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Transfer stock between stores</h1>
        </div>
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Transfer</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="gap-1">
                <FieldLabel htmlFor="trFrom" className={`text-[11px] ${REQUIRED}`}>From store</FieldLabel>
                <SearchableSelect id="trFrom" value={fromDepartmentId ? String(fromDepartmentId) : NONE} onValueChange={chooseFrom} options={fromOptions} placeholder="Choose the store" />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="trTo" className={`text-[11px] ${REQUIRED}`}>To store</FieldLabel>
                <SearchableSelect id="trTo" value={toId} onValueChange={setToId} options={toOptions} placeholder="Choose the store" />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="trDate" className={`text-[11px] ${REQUIRED}`}>Transfer date</FieldLabel>
                <Input id="trDate" type="date" max={options.today} value={head.transferDate} onChange={(e) => setHead((h) => ({ ...h, transferDate: e.target.value }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="trReason" className="text-[11px]">Reason (optional)</FieldLabel>
                <Input id="trReason" value={head.reason} maxLength={250} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, reason: e.target.value }))} />
              </Field>
            </CardContent>
          </Card>

          <StockAdder batches={options.batches} truncated={Boolean(options.truncated)} lines={lines} disabled={!from} onAdd={addBatch} />

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Batches to move</CardTitle>
              <span className="ml-auto text-[11px] text-muted-foreground">Expired batches are not offered: write them off instead.</span>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 overflow-x-auto">
              <TransferLinesTable rows={rows} hasStore={Boolean(from)} onChange={changeQuantity} onRemove={removeLine} />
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
            <Button type="button" onClick={() => setConfirmOpen(true)} disabled={cannotSave}>
              <ArrowRightLeft />
              {pending ? "Saving..." : "Save transfer"}
            </Button>
            {blocker && <span className="text-sm text-muted-foreground">{blocker}</span>}
          </div>
        </div>
        <aside>
          <Card size="sm" className="lg:sticky lg:top-3">
            <CardHeader className="border-b">
              <CardTitle className="text-sm">Transfer summary</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-1 text-xs" aria-label="Transfer summary">
                <Row label="From" value={from ? from.name : "—"} />
                <Row label="To" value={to ? to.name : "—"} />
                <Row label="Lines" value={String(rows.length)} />
                <Row label="Units" value={String(units)} strong />
              </dl>
            </CardContent>
          </Card>
        </aside>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !pending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Transfer this stock?</AlertDialogTitle>
            <AlertDialogDescription>
              {rows.length} {rows.length === 1 ? "line" : "lines"}, {units} {units === 1 ? "unit" : "units"}, from {from?.name} to {to?.name}. Stock moves now and the transfer cannot be edited or deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>Not yet</AlertDialogCancel>
            <AlertDialogAction type="button" disabled={pending || done} onClick={(event) => { event.preventDefault(); submit(); }}>
              Save transfer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Row({ label, value, strong = false }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "border-t pt-1 text-sm font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className="min-w-0 break-words text-right tabular-nums">{value}</dd>
    </div>
  );
}

// The inline "Add stock" row: choose the item, then one of its batches (the source store's, in date, not expired) and the units to move, then
// "Add to transfer". Adding the same batch again adds to its line (never a second line). Nothing is saved here.
function StockAdder({ batches, truncated = false, lines, disabled, onAdd }) {
  const [itemKey, setItemKey] = useState(NONE);
  const [batchKey, setBatchKey] = useState(NONE);
  const [qty, setQty] = useState("");

  const itemOptions = useMemo(() => {
    const seen = new Map();
    for (const b of batches) if (!seen.has(b.itemCode)) seen.set(b.itemCode, { value: b.itemCode, label: `${b.itemName} (${b.itemCode})` });
    return [...seen.values()];
  }, [batches]);
  const onLine = (batchId) => Number(lines.find((l) => l.batchId === batchId)?.quantity) || 0;
  const batchChoices = itemKey === NONE ? [] : batches.filter((b) => b.itemCode === itemKey);
  const batchOptions = batchChoices.map((b) => ({ value: String(b.batchId), label: `${b.batchNo} · exp ${b.expiryDate ?? "—"} · on hand ${b.qtyOnHand} ${b.unit}` }));
  const batch = batchChoices.find((b) => String(b.batchId) === batchKey) ?? null;
  const left = batch ? batch.qtyOnHand - onLine(batch.batchId) : 0;
  const amount = Number(qty) || 0;
  const canAdd = !disabled && Boolean(batch) && amount >= 1 && left >= 1;

  function chooseItem(value) {
    setItemKey(value);
    const own = batches.filter((b) => b.itemCode === value);
    setBatchKey(own.length === 1 ? String(own[0].batchId) : NONE); // one batch only: pick it for the user
    setQty("");
  }

  function add() {
    onAdd(batch.batchId, Math.min(amount, left));
    setBatchKey(NONE);
    setQty("");
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Add stock</CardTitle>
        <span className="ml-auto text-[11px] text-muted-foreground">Item, batch and units, then Add to transfer.</span>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {truncated && (
          <p className="text-sm text-muted-foreground">This store holds a great many batches and the list may be cut off. Type the item name to narrow it.</p>
        )}
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_7rem_auto]">
          <Field className="gap-1">
            <FieldLabel htmlFor="trItem" className="text-[11px]">Item</FieldLabel>
            <SearchableSelect id="trItem" value={itemKey} onValueChange={chooseItem} options={itemOptions} disabled={disabled} placeholder={disabled ? "Choose the store first" : "Type the item name"} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="trBatch" className="text-[11px]">Batch</FieldLabel>
            <SearchableSelect id="trBatch" value={batchKey} onValueChange={setBatchKey} options={batchOptions} disabled={disabled || itemKey === NONE} placeholder="Choose the batch" />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="trQty" className="text-[11px]">Quantity</FieldLabel>
            <Input
              id="trQty"
              inputMode="numeric"
              className="text-right"
              maxLength={7}
              autoComplete="off"
              disabled={disabled || !batch}
              value={qty}
              onChange={(e) => {
                const text = e.target.value.replace(/\D/g, "");
                setQty(text !== "" && batch && Number(text) > left ? String(Math.max(left, 0)) : text);
              }}
            />
          </Field>
          <Button type="button" variant="outline" disabled={!canAdd} onClick={add}>
            <Plus /> Add to transfer
          </Button>
        </div>
        {batch && (
          <p className="text-xs text-muted-foreground">
            {batch.itemName} · batch <span className="font-mono">{batch.batchNo}</span> · expires {batch.expiryDate ?? "—"} · on hand {batch.qtyOnHand} {batch.unit}
            {onLine(batch.batchId) > 0 ? ` · ${onLine(batch.batchId)} already on the transfer` : ""} · you can add up to {Math.max(left, 0)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
