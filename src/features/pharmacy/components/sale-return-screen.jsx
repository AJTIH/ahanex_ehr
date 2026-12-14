"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, PackageMinus, Undo2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWithAction } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { fromPaise, toPaise } from "@/features/inventory/rules/stock-rules";
import { PAYMENT_MODES } from "@/features/visit/constants/visit-constants";
import { savePharmacySaleReturnAction } from "../actions/pharmacy-actions";
import { paths } from "../constants/pharmacy-constants";
import { refundDue, returnLineFigures, returnTotals } from "../rules/sale-return-rules";
import { SaleReturnLinesTable } from "./sale-return-lines-table";
import { SaleReturnTotals, money } from "./sale-return-totals";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ZERO = { taxableAmount: "0.00", cgstAmount: "0.00", sgstAmount: "0.00", lineTotal: "0.00" };
const PICK_LIMIT = 200; // the repository's cap on the picker rows

// One sale line with the text typed in its quantity box: the figures come from the same rules the server uses, with the credit taken by earlier
// returns (returnedBefore) so a partial return adds up exactly. A rule that throws becomes a message on the row and blocks saving.
function rowOf(line, text) {
  const quantity = Number(text) || 0;
  if (quantity === 0) return { line, quantity: text, figures: ZERO, error: null };
  const saleLine = { quantity: line.sold, taxableAmount: line.taxableAmount, cgstAmount: line.cgstAmount, sgstAmount: line.sgstAmount };
  try {
    return { line, quantity: text, figures: returnLineFigures({ saleLine, returnedBefore: line.returnedBefore, quantity }), error: null };
  } catch (error) {
    return { line, quantity: text, figures: ZERO, error: error.message };
  }
}

// The pharmacy sale-return desk (the same layout as the procedure billing desk): pick a sale, say how many units of each batch come back, give
// the reason, optionally give the money back at once, and save. The patient and the store are the sale's own (shown, never typed). Nothing is
// saved until "Save return" and the confirm. The server checks everything again; the credit figures here are the server's own functions.
//   options: pharmacySaleReturnService.formOptions { today, sales: [{ id, saleNo, saleDate, partyName, uhid, totalAmount, fullyReturned }], pickerDays, canRefund }
//   initialSale: pharmacySaleReturnService.saleForReturn { sale, lines: [{ saleLineId, itemName, batchNo, sold, returned, returnable, ..., returnedBefore }], money } or null
//   loadError: the server's refusal to open the chosen sale (e.g. SALE_NOT_RETURNABLE), shown in the page instead of the desk's lines
export function SaleReturnScreen({ options, initialSale = null, canPrint = false, loadError = null }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const sale = initialSale?.sale ?? null;
  const lines = useMemo(() => initialSale?.lines ?? [], [initialSale]);
  const owed = initialSale?.money ?? null;

  const [quantities, setQuantities] = useState({}); // saleLineId -> typed text
  const [head, setHead] = useState({ returnDate: options.today, reason: "" });
  const [refundOn, setRefundOn] = useState(false);
  const [refundMode, setRefundMode] = useState("CASH");
  const [refundRef, setRefundRef] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID()); // one per attempt: kept when a try fails, so a retry never makes two returns
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [done, setDone] = useState(false); // saved: Save stays off until the page has moved on
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const rows = useMemo(() => lines.map((l) => rowOf(l, quantities[l.saleLineId] ?? "")), [lines, quantities]);
  const chosen = rows.filter((r) => Number(r.quantity) > 0);
  const good = chosen.filter((r) => !r.error);
  const totals = returnTotals(good.map((r) => r.figures));
  const hasRowError = chosen.some((r) => r.error);

  // Refund now = min(the credit note's face value, what the sale owes once this return counts). "Counts" with the EXACT line totals, as the server does.
  const exactCreditP = good.reduce((t, r) => t + toPaise(r.figures.lineTotal), 0);
  const dueAfter = sale && owed ? refundDue({ paid: sale.paidAmount, total: sale.totalAmount, returnsCredited: fromPaise(toPaise(owed.returnsCredited) + exactCreditP), refunded: sale.refundedAmount }) : "0.00";
  const canOfferRefund = options.canRefund && chosen.length > 0 && toPaise(dueAfter) > 0;
  const refundAmount = fromPaise(Math.min(toPaise(totals.totalAmount), toPaise(dueAfter)));
  const giveNow = canOfferRefund && refundOn;
  const mode = PAYMENT_MODES[refundMode];
  const refundRefMissing = giveNow && mode.needsReference && !refundRef.trim();

  const reason = head.reason.trim();
  const dateError = !head.returnDate
    ? "Enter the return date."
    : head.returnDate > options.today
      ? "The return date cannot be in the future."
      : sale && head.returnDate < sale.saleDate
        ? "The return date cannot be before the sale date."
        : null;
  const reasonError = head.reason !== "" && reason.length < 3 ? "Give the reason for the return." : null;
  const blocker = !sale
    ? "Choose the sale."
    : chosen.length === 0
      ? "Enter the quantity to return on at least one line."
      : reason.length < 3
        ? "Give the reason for the return."
        : dateError
          ? dateError
          : hasRowError
            ? "Fix the lines marked in red."
            : refundRefMissing
              ? "Enter the transaction or approval number for the refund."
              : null;
  const cannotSave = pending || done || !online || Boolean(blocker);

  function changeQuantity(saleLineId, text) {
    const line = lines.find((l) => l.saleLineId === saleLineId);
    // Capped at what can still be returned (the server is the authority).
    const capped = text !== "" && Number(text) > line.returnable ? (line.returnable > 0 ? String(line.returnable) : "") : text;
    setQuantities((current) => ({ ...current, [saleLineId]: capped }));
    setSubmitError(null);
  }

  function submit() {
    setSubmitError(null);
    startTransition(async () => {
      const data = {
        saleId: sale.id,
        returnDate: head.returnDate,
        reason,
        lines: chosen.map((r) => ({ saleLineId: r.line.saleLineId, quantity: Number(r.quantity) })),
        refundNow: giveNow ? { mode: refundMode, reference: mode.needsReference ? refundRef.trim() || null : null } : null,
        requestId,
      };
      try {
        const result = await unwrapAction(savePharmacySaleReturnAction(data));
        setRequestId(crypto.randomUUID());
        setDone(true);
        setConfirmOpen(false);
        notifyWithAction({
          title: "Medicine returned",
          description: `${result.returnNo} · ${money(result.totalAmount)}${result.refund ? ` · ${formatRupees(result.refund.amount)} refunded` : ""}`,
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
          <h1 className="font-heading text-2xl font-bold tracking-tight">{sale ? `Return medicine against ${sale.saleNo}` : "Return medicine from a sale"}</h1>
        </div>
        <SalePicker sales={options.sales} currentId={sale?.id ?? null} pickerDays={options.pickerDays} />
      </header>

      {loadError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {loadError}
        </p>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>{sale ? `Sale ${sale.saleNo}` : "Sale"}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {sale ? (
                <dl className="grid gap-x-6 gap-y-1 text-sm sm:col-span-2 lg:col-span-4 lg:grid-cols-4">
                  <Fact label="Patient" value={sale.partyName} />
                  <Fact label="UHID" value={sale.uhid ?? "Counter sale"} />
                  <Fact label="Sold on" value={sale.saleDate} />
                  <Fact label="Sale total" value={formatRupees(sale.totalAmount)} />
                </dl>
              ) : null}
              <Field className="gap-1" data-invalid={Boolean(dateError) || undefined}>
                <FieldLabel htmlFor="retDate" className={`text-[11px] ${REQUIRED}`}>Return date</FieldLabel>
                <Input id="retDate" type="date" min={sale?.saleDate} max={options.today} value={head.returnDate} aria-invalid={Boolean(dateError) || undefined} onChange={(e) => setHead((h) => ({ ...h, returnDate: e.target.value }))} />
                {dateError && sale && <FieldError className="text-xs">{dateError}</FieldError>}
              </Field>
              <Field className="gap-1 sm:col-span-2 lg:col-span-3" data-invalid={Boolean(reasonError) || undefined}>
                <FieldLabel htmlFor="retReason" className={`text-[11px] ${REQUIRED}`}>Reason</FieldLabel>
                <Input id="retReason" value={head.reason} maxLength={250} autoComplete="off" aria-invalid={Boolean(reasonError) || undefined} onChange={(e) => setHead((h) => ({ ...h, reason: e.target.value }))} />
                {reasonError && <FieldError className="text-xs">{reasonError}</FieldError>}
              </Field>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader className="border-b">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <CardTitle>Items to return</CardTitle>
                <span className="text-[11px] text-muted-foreground">Leave a line blank to keep it.</span>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 overflow-x-auto">
              <SaleReturnLinesTable rows={rows} onChange={changeQuantity} />
            </CardContent>
          </Card>

          {canOfferRefund && (
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle>Money back</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <Checkbox id="retRefundNow" checked={refundOn} onCheckedChange={(v) => setRefundOn(v === true)} />
                  <FieldLabel htmlFor="retRefundNow" className="text-xs">Refund now</FieldLabel>
                </div>
                <p className="text-sm text-muted-foreground">
                  The sale owes {formatRupees(dueAfter)} after this return. {refundOn ? `${formatRupees(refundAmount)} goes back now.` : "Leave it unchecked to refund it later from the sales list."}
                </p>
                {refundOn && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field className="gap-1">
                      <FieldLabel htmlFor="retRefundMode" className="text-[11px]">Returned by</FieldLabel>
                      <Select value={refundMode} onValueChange={setRefundMode}>
                        <SelectTrigger id="retRefundMode" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.values(PAYMENT_MODES).map((m) => (
                            <SelectItem key={m.value} value={m.value}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    {mode.needsReference && (
                      <Field className="gap-1" data-invalid={refundRefMissing || undefined}>
                        <FieldLabel htmlFor="retRefundRef" className={`text-[11px] ${REQUIRED}`}>{mode.referenceLabel}</FieldLabel>
                        <Input id="retRefundRef" value={refundRef} maxLength={40} autoComplete="off" aria-invalid={refundRefMissing || undefined} onChange={(e) => setRefundRef(e.target.value)} />
                      </Field>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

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
            {blocker && sale && <span className="text-sm text-muted-foreground">{blocker}</span>}
          </div>
        </div>
        <aside>
          <SaleReturnTotals totals={totals} />
        </aside>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !pending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take this medicine back?</AlertDialogTitle>
            <AlertDialogDescription>
              {chosen.length} {chosen.length === 1 ? "line" : "lines"} from {sale?.saleNo}, taxable {money(totals.taxableTotal)}, tax {money(fromPaise(toPaise(totals.cgstTotal) + toPaise(totals.sgstTotal)))}, round-off {money(totals.roundOff)}, credit note value {money(totals.totalAmount)}.{" "}
              {giveNow ? `${formatRupees(refundAmount)} is refunded now by ${mode.label.toLowerCase()}. ` : ""}
              Stock goes back now and the return cannot be edited or deleted.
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
      <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium">{value}</dd>
    </div>
  );
}

// The recent standing sales as a table: filter by sale date (from / to) and search by sale number, UHID or name; "Use" opens the desk against that
// sale (the page then loads its lines; nothing is saved here). A fully returned sale is shown but cannot be chosen. The list is a window (the last
// pickerDays days, at most PICK_LIMIT sales), and the dialog says so.
function SalePicker({ sales, currentId, pickerDays }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const text = q.trim().toLowerCase();
  const shown = sales.filter(
    (s) => (!from || s.saleDate >= from) && (!to || s.saleDate <= to) && (!text || [s.saleNo, s.partyName, s.uhid].some((v) => v && String(v).toLowerCase().includes(text))),
  );
  const filtered = Boolean(text || from || to);
  const months = Math.round(pickerDays / 30);

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <ClipboardList /> Recent sales
        <Badge variant={sales.length > 0 ? "default" : "secondary"}>{sales.length}</Badge>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Recent sales</DialogTitle>
            <DialogDescription>
              {sales.length >= PICK_LIMIT ? `The latest ${PICK_LIMIT} sales of the last ${months} months. Older sales are not listed here.` : `Sales of the last ${months} months (the sales that still stand).`}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-[9rem_9rem_1fr]">
            <Field className="gap-1">
              <FieldLabel htmlFor="retPickFrom" className="text-[11px]">From date</FieldLabel>
              <Input id="retPickFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="retPickTo" className="text-[11px]">To date</FieldLabel>
              <Input id="retPickTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="retPickSearch" className="text-[11px]">UHID or name</FieldLabel>
              <Input id="retPickSearch" value={q} maxLength={40} autoComplete="off" placeholder="UHID, patient name or sale number" onChange={(e) => setQ(e.target.value)} />
            </Field>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead className="w-28">Sale no.</TableHead>
                <TableHead className="w-24">Sale date</TableHead>
                <TableHead className="w-28">UHID</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead className="w-24 text-right">Total</TableHead>
                <TableHead className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No sales in the last {months} months{filtered ? " match these filters" : ""}.
                  </TableCell>
                </TableRow>
              )}
              {shown.map((s, index) => (
                <TableRow key={s.id}>
                  <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                  <TableCell className="font-mono">{s.saleNo}</TableCell>
                  <TableCell className="tabular-nums">{s.saleDate}</TableCell>
                  <TableCell className="font-mono text-xs">{s.uhid ?? "—"}</TableCell>
                  <TableCell className="font-medium">{s.partyName}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(s.totalAmount)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-end gap-0.5">
                      {s.notReturnableReason ? (
                        <>
                          <Button size="sm" variant="outline" disabled aria-label={`${s.saleNo} not returnable`}>
                            Not returnable
                          </Button>
                          <span className="max-w-48 whitespace-normal text-right text-[11px] text-muted-foreground">{s.notReturnableReason}</span>
                        </>
                      ) : s.fullyReturned ? (
                        <Button size="sm" variant="outline" disabled aria-label={`${s.saleNo} fully returned`}>
                          Fully returned
                        </Button>
                      ) : s.id === currentId ? (
                        <Button size="sm" variant="outline" disabled aria-label={`${s.saleNo} in use`}>
                          <Undo2 /> In use
                        </Button>
                      ) : (
                        <Button asChild size="sm" variant="outline">
                          <Link href={`${paths.newReturn}?sale=${s.id}`} aria-label={`Use ${s.saleNo}`}>
                            <Undo2 /> Use
                          </Link>
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>
    </>
  );
}
