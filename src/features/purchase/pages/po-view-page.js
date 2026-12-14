import { gstStateName } from "@/constants/gst-states";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { PO_TYPES, paths } from "../constants/purchase-constants";
import { PoRowActions } from "../components/po-row-actions";
import { PoStatusBadge } from "../components/po-status-badge";
import { PoTotals } from "../components/po-totals";
import { poRights } from "./po-rights";

export const metadata = { title: "Purchase order — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// One purchase order: the header, the lines with ordered / received / outstanding, the receipts made against it and what happened to it.
export default async function PoViewPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.PO.ACCESS"); // this page
  let found;
  try {
    found = await purchaseOrderService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "PURCHASE_ORDER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { po, lines, receipts } = found;
  const inter = po.supplyType === "INTER";
  const history = [
    { at: po.createdAt, text: "Created" },
    po.issuedAt && { at: po.issuedAt, text: "Issued" },
    po.closedAt && { at: po.closedAt, text: `Closed. Reason: ${po.closeReason}` },
    po.cancelledAt && { at: po.cancelledAt, text: `Cancelled. Reason: ${po.cancelReason}` },
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
            <Link href={paths.orders}>
              <ArrowLeft /> Purchase orders
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-2xl font-bold tracking-tight">
              Purchase order <span className="font-mono">{po.poNo}</span>
            </h1>
            <PoStatusBadge status={po.status} />
          </div>
        </div>
        <PoRowActions po={po} rights={poRights(actor)} />
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Order</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <Fact label="Supplier" value={`${po.supplierName} (${po.supplierCode})`} />
                <Fact label="Supplier GSTIN" value={po.supplierGstin ?? "Not set"} />
                <Fact label="Supplier state" value={gstStateName(po.supplierStateCode) ?? po.supplierStateCode ?? "Not set"} />
                <Fact label="Tax" value={inter ? "Other state: IGST" : "Same state: CGST and SGST"} />
                <Fact label="Receiving store" value={po.departmentName} />
                <Fact label="Type" value={PO_TYPES[po.poType]?.label ?? po.poType} />
                <Fact label="Order date" value={po.poDate} />
                <Fact label="Expected date" value={po.expectedDate ?? "Not set"} />
                {po.notes && <Fact label="Notes" value={po.notes} />}
              </dl>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Items</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">#</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Ordered</TableHead>
                    <TableHead className="text-right">Received</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="text-right max-md:hidden">Rate</TableHead>
                    <TableHead className="text-right max-md:hidden">Disc %</TableHead>
                    <TableHead className="max-md:hidden">GST</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="tabular-nums text-muted-foreground">{l.lineNo}</TableCell>
                      <TableCell>
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-medium">{l.itemName}</span>
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {l.itemCode}
                            {l.hsnCode ? ` · HSN ${l.hsnCode}` : ""}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{l.orderedQuantity}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.receivedQuantity}</TableCell>
                      <TableCell className="text-right tabular-nums">{Math.max(0, l.orderedQuantity - l.receivedQuantity)}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(l.unitCost)}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{Number(l.discountPercent)}</TableCell>
                      <TableCell className="max-md:hidden">{gstRateLabel(l.gstRate)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatRupees(l.lineTotal)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle>Receipts against this order</CardTitle>
              </CardHeader>
              <CardContent>
                {receipts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing has been received yet.</p>
                ) : (
                  <ul className="flex flex-col divide-y text-sm">
                    {receipts.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <Link href={`${paths.receipts}/${r.id}`} className="font-mono text-xs font-medium hover:underline">
                          {r.receiptNo}
                        </Link>
                        <span className="text-muted-foreground">
                          invoice {r.supplierInvoiceNo} · {r.receiptDate}
                        </span>
                        <span className="tabular-nums">{formatRupees(r.totalAmount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle>History</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col divide-y text-sm">
                  {history.map((h) => (
                    <li key={h.text} className="flex flex-wrap justify-between gap-2 py-1.5">
                      <span>{h.text}</span>
                      <span className="text-muted-foreground">{when(h.at)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        </div>
        <aside>
          <PoTotals totals={{ subtotal: po.subtotal, discountTotal: po.discountTotal, taxableTotal: po.taxableTotal, cgstTotal: po.cgstTotal, sgstTotal: po.sgstTotal, igstTotal: po.igstTotal, roundOff: po.roundOff, totalAmount: po.totalAmount }} supply={po.supplyType} />
        </aside>
      </div>
    </div>
  );
}

function Fact({ label, value }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium">{value}</dd>
    </div>
  );
}
