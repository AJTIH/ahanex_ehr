"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PackageMinus } from "lucide-react";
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
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { fromPaise, toPaise } from "@/features/inventory/rules/stock-rules";
import { savePurchaseReturnAction } from "../actions/purchase-actions";
import { paths } from "../constants/purchase-constants";
import { creditUnits, returnLineFigures, returnTotals } from "../rules/return-rules";
import { ReturnLinesTable } from "./return-lines-table";
import { ReturnTotals } from "./return-totals";
import { money } from "./po-totals";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ZERO = { taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "0.00", lineTotal: "0.00" };
const ALL = "none";

// One receipt line with the text typed in its quantity box: the credit units and the figures come from the same rules the server uses.
// A rule that throws (earlier returns that do not match the line) becomes a message on the row and blocks saving.
function rowOf(line, text) {
  const quantity = Number(text) || 0;
  const units = creditUnits({ billedQuantity: line.quantity, freeQuantity: line.freeQuantity, returnedBefore: line.returned, quantity });
  if (quantity === 0) return { line, quantity: text, units, figures: ZERO, error: null };
  try {
    return { line, quantity: text, units, figures: returnLineFigures({ receiptLine: line, creditedBefore: line.creditedBefore, creditUnits: units }), error: null };
  } catch (error) {
    return { line, quantity: text, units, figures: ZERO, error: error.message };
  }
}

// The purchase return desk (the same layout as the procedure billing desk): pick a goods receipt, say how many units of each batch go back,
// give the reason, and save. The supplier and the store are the receipt's own (shown, never typed). Nothing is saved until "Save return" and
// the confirm. The server checks everything again; the credit figures here are the server's own functions (return-rules).
//   options: purchaseReturnService.formOptions { today, receipts: [{ id, receiptNo, receiptDate, supplierId, supplierName, supplierCode, departmentName, supplierInvoiceNo, invoiceDate, totalAmount }] }
//   initialReceipt: purchaseReturnService.receiptForReturn { receipt, lines: [{ receiptLineId, itemName, batchNo, quantity, freeQuantity, received, returned, onHand, returnable, ..., creditedBefore }] } or null
export function ReturnScreen({ options, initialReceipt = null, canPrint = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const receipt = initialReceipt?.receipt ?? null;
  const lines = useMemo(() => initialReceipt?.lines ?? [], [initialReceipt]);

  const [quantities, setQuantities] = useState({}); // receiptLineId -> typed text
  const [head, setHead] = useState({ returnDate: options.today, supplierCreditNoteNo: "", reason: "" });
  const [requestId, setRequestId] = useState(() => crypto.randomUUID()); // one per attempt: kept when a try fails, so a retry never makes two returns
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [done, setDone] = useState(false); // saved: Save stays off until the page has moved on
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const rows = useMemo(() => lines.map((l) => rowOf(l, quantities[l.receiptLineId] ?? "")), [lines, quantities]);
  const chosen = rows.filter((r) => Number(r.quantity) > 0);
  const totals = returnTotals(chosen.filter((r) => !r.error).map((r) => r.figures));
  const supply = receipt ? receipt.supplyType : null;
  const hasRowError = chosen.some((r) => r.error);

  const reason = head.reason.trim();
  const blocker = !receipt
    ? "Choose the goods receipt."
    : chosen.length === 0
      ? "Enter the quantity to return on at least one line."
      : reason.length < 3
        ? "Give the reason for the return."
        : !head.returnDate
          ? "Enter the return date."
          : head.returnDate > options.today
            ? "The return date cannot be in the future."
            : head.returnDate < receipt.receiptDate
              ? "The return date cannot be before the goods were received."
              : hasRowError
                ? "Fix the lines marked in red."
                : null;
  const cannotSave = pending || done || !online || Boolean(blocker);

  function changeQuantity(receiptLineId, text) {
    const line = lines.find((l) => l.receiptLineId === receiptLineId);
    // Capped at what can still be returned (the server is the authority).
    const capped = text !== "" && Number(text) > line.returnable ? (line.returnable > 0 ? String(line.returnable) : "") : text;
    setQuantities((current) => ({ ...current, [receiptLineId]: capped }));
    setSubmitError(null);
  }

  function submit() {
    setSubmitError(null);
    startTransition(async () => {
      const data = {
        receiptId: receipt.id,
        returnDate: head.returnDate,
        supplierCreditNoteNo: head.supplierCreditNoteNo.trim() || null,
        reason,
        lines: chosen.map((r) => ({ receiptLineId: r.line.receiptLineId, quantity: Number(r.quantity) })),
        requestId,
      };
      try {
        const result = await unwrapAction(savePurchaseReturnAction(data));
        setRequestId(crypto.randomUUID());
        setDone(true);
        setConfirmOpen(false);
        notifyWithAction({
          title: "Stock returned",
          description: `${result.returnNo} · ${money(result.totalAmount)}`,
          actionLabel: "Print",
          onAction: canPrint ? () => router.push(paths.returnPrint(result.id)) : undefined,
        });
        router.push(paths.returnView(result.id));
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setConfirmOpen(false);
        setSubmitError(message);
        notifyError("Couldn't save the return", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{receipt ? `Return goods against ${receipt.receiptNo}` : "Return goods to a supplier"}</h1>
        </div>
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>{receipt ? `Goods receipt ${receipt.receiptNo}` : "Goods receipt"}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <ReceiptChooser receipts={options.receipts} currentId={receipt?.id ?? null} onChoose={(id) => router.push(`${paths.newReturn}?receipt=${id}`)} />
              {receipt && (
                <dl className="grid gap-x-6 gap-y-1 text-sm sm:col-span-2 lg:col-span-4 lg:grid-cols-4">
                  <Fact label="Supplier" value={`${receipt.supplierName} (${receipt.supplierCode})`} />
                  <Fact label="Store" value={receipt.departmentName} />
                  <Fact label="Invoice no." value={receipt.supplierInvoiceNo} />
                  <Fact label="Invoice date" value={receipt.invoiceDate} />
                </dl>
              )}
              <Field className="gap-1">
                <FieldLabel htmlFor="retDate" className={`text-[11px] ${REQUIRED}`}>Return date</FieldLabel>
                <Input id="retDate" type="date" min={receipt?.receiptDate} max={options.today} value={head.returnDate} onChange={(e) => setHead((h) => ({ ...h, returnDate: e.target.value }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="retCreditNote" className="text-[11px]">Supplier credit note no.</FieldLabel>
                <Input id="retCreditNote" value={head.supplierCreditNoteNo} maxLength={40} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, supplierCreditNoteNo: e.target.value }))} />
              </Field>
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel htmlFor="retReason" className={`text-[11px] ${REQUIRED}`}>Reason</FieldLabel>
                <Input id="retReason" value={head.reason} maxLength={250} autoComplete="off" onChange={(e) => setHead((h) => ({ ...h, reason: e.target.value }))} />
              </Field>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Items to return</CardTitle>
              <span className="ml-auto text-[11px] text-muted-foreground">Leave a line blank to keep it.</span>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 overflow-x-auto">
              <ReturnLinesTable rows={rows} supply={supply} onChange={changeQuantity} />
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
              <PackageMinus />
              {pending ? "Saving..." : "Save return"}
            </Button>
            {blocker && receipt && <span className="text-sm text-muted-foreground">{blocker}</span>}
          </div>
        </div>
        <aside>
          <ReturnTotals totals={totals} supply={supply} />
        </aside>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !pending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Return this stock?</AlertDialogTitle>
            <AlertDialogDescription>
              {chosen.length} {chosen.length === 1 ? "line" : "lines"} to {receipt?.supplierName}, taxable {money(totals.taxableTotal)}, tax {money(supply === "INTER" ? totals.igstTotal : fromPaise(toPaise(totals.cgstTotal) + toPaise(totals.sgstTotal)))}, round-off {money(totals.roundOff)}, debit note value {money(totals.totalAmount)}.
              Stock goes down now and the return cannot be edited or deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>Not yet</AlertDialogCancel>
            <AlertDialogAction type="button" disabled={pending || done} onClick={(event) => { event.preventDefault(); submit(); }}>
              Save return
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Fact({ label, value }) {
  return (
    <div className="flex gap-2">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium">{value}</dd>
    </div>
  );
}

// The recent goods receipts, chosen in place (no pop-up): filter by supplier, then pick the receipt; the page then loads its lines. The list comes
// from formOptions, so the supplier filter works on those rows. Nothing is saved here.
function ReceiptChooser({ receipts, currentId, onChoose }) {
  const [supplierId, setSupplierId] = useState(ALL);
  const suppliers = useMemo(() => {
    const map = new Map();
    for (const r of receipts) if (!map.has(r.supplierId)) map.set(r.supplierId, { value: String(r.supplierId), label: `${r.supplierName} (${r.supplierCode})` });
    return [...map.values()];
  }, [receipts]);
  const shown = supplierId === ALL ? receipts : receipts.filter((r) => String(r.supplierId) === supplierId);
  const options = shown.map((r) => ({ value: String(r.id), label: `${r.receiptNo} · ${r.supplierName} · invoice ${r.supplierInvoiceNo} · ${r.receiptDate} · ${formatRupees(r.totalAmount)}` }));

  return (
    <>
      <Field className="gap-1">
        <FieldLabel htmlFor="retPickSupplier" className="text-[11px]">Supplier</FieldLabel>
        <SearchableSelect id="retPickSupplier" value={supplierId} onValueChange={setSupplierId} noneLabel="All suppliers" options={suppliers} placeholder="All suppliers" />
      </Field>
      <Field className="gap-1 sm:col-span-1 lg:col-span-3">
        <FieldLabel htmlFor="retReceipt" className={`text-[11px] ${REQUIRED}`}>Goods receipt</FieldLabel>
        <SearchableSelect
          id="retReceipt"
          value={currentId ? String(currentId) : ALL}
          onValueChange={(value) => value !== ALL && value !== String(currentId) && onChoose(value)}
          options={options}
          placeholder={shown.length === 0 ? "No goods receipts in the last year" : "Type the receipt or invoice number"}
        />
      </Field>
    </>
  );
}
