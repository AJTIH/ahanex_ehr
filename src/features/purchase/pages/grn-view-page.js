import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";
import { fromPaise, toPaise } from "@/features/inventory/rules/stock-rules";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { RECEIPT_TYPES, paths } from "../constants/purchase-constants";
import { PoTotals } from "../components/po-totals";
import { grnRights } from "./grn-rights";

export const metadata = { title: "Goods receipt — Ahanex" };

// One goods receipt: the header, every batch received (quantity, free quantity, rate, tax) and the totals. A receipt is never edited.
export default async function GrnViewPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.GRN.ACCESS"); // this page
  let found;
  try {
    found = await goodsReceiptService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "GOODS_RECEIPT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { receipt, lines } = found;
  const rights = grnRights(actor);
  // The receipt keeps no subtotal: it is the taxable value plus the discount (taxable = gross - discount).
  const inter = receipt.supplyType === "INTER";

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
            <Link href={paths.receipts}>
              <ArrowLeft /> Goods receipts
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-2xl font-bold tracking-tight">
              Goods receipt <span className="font-mono">{receipt.receiptNo}</span>
            </h1>
            <Badge variant="outline">{RECEIPT_TYPES[receipt.receiptType]?.label ?? receipt.receiptType}</Badge>
          </div>
        </div>
        {rights.canPrint && (
          <Button asChild variant="outline">
            <Link href={`${paths.receipts}/${receipt.id}/print`}>
              <Printer /> Print
            </Link>
          </Button>
        )}
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Receipt</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <Fact label="Supplier" value={`${receipt.supplierName} (${receipt.supplierCode})`} />
                <Fact label="Supplier GSTIN" value={receipt.supplierGstin ?? "Not set"} />
                <Fact label="Supplier invoice" value={receipt.supplierInvoiceNo} />
                <Fact label="Invoice date" value={receipt.invoiceDate} />
                <Fact label="Received on" value={receipt.receiptDate} />
                <Fact label="Store" value={receipt.departmentName} />
                <Fact label="Tax" value={inter ? "Other state: IGST" : "Same state: CGST and SGST"} />
                {receipt.poId && (
                  <div className="flex gap-2">
                    <dt className="w-32 shrink-0 text-muted-foreground">Purchase order</dt>
                    <dd className="min-w-0 font-medium">
                      <Link href={`${paths.orders}/${receipt.poId}`} className="font-mono hover:underline">
                        {receipt.poNo}
                      </Link>
                    </dd>
                  </div>
                )}
                {receipt.notes && <Fact label="Notes" value={receipt.notes} />}
              </dl>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Items received</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">#</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead className="max-md:hidden">Expiry</TableHead>
                    <TableHead className="text-right max-md:hidden">MRP</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Free</TableHead>
                    <TableHead className="text-right max-md:hidden">Rate</TableHead>
                    <TableHead className="text-right max-lg:hidden">Disc %</TableHead>
                    <TableHead className="max-lg:hidden">GST</TableHead>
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
                      <TableCell className="font-mono text-xs">{l.batchNo}</TableCell>
                      <TableCell className="max-md:hidden">{l.expiryDate ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(l.mrp)}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.freeQuantity}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(l.unitCost)}</TableCell>
                      <TableCell className="text-right tabular-nums max-lg:hidden">{Number(l.discountPercent)}</TableCell>
                      <TableCell className="max-lg:hidden">{gstRateLabel(l.gstRate)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatRupees(l.lineTotal)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
        <aside>
          <PoTotals
            totals={{ subtotal: fromPaise(toPaise(receipt.taxableTotal) + toPaise(receipt.discountTotal)), discountTotal: receipt.discountTotal, taxableTotal: receipt.taxableTotal, cgstTotal: receipt.cgstTotal, sgstTotal: receipt.sgstTotal, igstTotal: receipt.igstTotal, roundOff: receipt.roundOff, totalAmount: receipt.totalAmount }}
            supply={receipt.supplyType}
          />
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
