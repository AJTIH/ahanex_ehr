import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";
import { purchaseReturnService } from "@/features/purchase/services/purchaseReturnService";
import { paths } from "../constants/purchase-constants";
import { ReturnTotals } from "../components/return-totals";
import { returnRights } from "./return-rights";

export const metadata = { title: "Purchase return — Ahanex" };

// One purchase return (debit note): the header, every batch sent back (quantity, credit units, tax) and the totals. A return is never edited.
export default async function ReturnViewPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.RETURN.ACCESS"); // this page
  let found;
  try {
    found = await purchaseReturnService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "PURCHASE_RETURN_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { purchaseReturn: ret, lines } = found;
  const rights = returnRights(actor);
  const inter = ret.supplyType === "INTER";

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
            <Link href={paths.returns}>
              <ArrowLeft /> Purchase returns
            </Link>
          </Button>
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Debit note <span className="font-mono">{ret.returnNo}</span>
          </h1>
        </div>
        {rights.canPrint && (
          <Button asChild variant="outline">
            <Link href={paths.returnPrint(ret.id)}>
              <Printer /> Print
            </Link>
          </Button>
        )}
      </header>

      <div className="grid items-start gap-3 lg:grid-cols-[1fr_17rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Return</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <Fact label="Supplier" value={`${ret.supplierName} (${ret.supplierCode})`} />
                <Fact label="Supplier GSTIN" value={ret.supplierGstin ?? "Not set"} />
                <div className="flex gap-2">
                  <dt className="w-32 shrink-0 text-muted-foreground">Goods receipt</dt>
                  <dd className="min-w-0 font-medium">
                    <Link href={`${paths.receipts}/${ret.receiptId}`} className="font-mono hover:underline">
                      {ret.receiptNo}
                    </Link>
                  </dd>
                </div>
                <Fact label="Supplier invoice" value={`${ret.supplierInvoiceNo} dated ${ret.invoiceDate}`} />
                <Fact label="Returned on" value={ret.returnDate} />
                <Fact label="Store" value={ret.departmentName} />
                <Fact label="Credit note no." value={ret.supplierCreditNoteNo ?? "Not given"} />
                <Fact label="Tax" value={inter ? "Other state: IGST" : "Same state: CGST and SGST"} />
                <Fact label="Created by" value={ret.createdByName ?? "—"} />
                <Fact label="Reason" value={ret.reason} />
              </dl>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Items returned</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">#</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Credit units</TableHead>
                    <TableHead className="text-right max-md:hidden">Rate</TableHead>
                    <TableHead className="max-lg:hidden">GST</TableHead>
                    <TableHead className="text-right max-md:hidden">Taxable</TableHead>
                    {inter ? (
                      <TableHead className="text-right max-lg:hidden">IGST</TableHead>
                    ) : (
                      <>
                        <TableHead className="text-right max-lg:hidden">CGST</TableHead>
                        <TableHead className="text-right max-lg:hidden">SGST</TableHead>
                      </>
                    )}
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
                      <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.creditQuantity}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(l.unitCost)}</TableCell>
                      <TableCell className="max-lg:hidden">{gstRateLabel(l.gstRate)}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(l.taxableAmount)}</TableCell>
                      {inter ? (
                        <TableCell className="text-right tabular-nums max-lg:hidden">{formatRupees(l.igstAmount)}</TableCell>
                      ) : (
                        <>
                          <TableCell className="text-right tabular-nums max-lg:hidden">{formatRupees(l.cgstAmount)}</TableCell>
                          <TableCell className="text-right tabular-nums max-lg:hidden">{formatRupees(l.sgstAmount)}</TableCell>
                        </>
                      )}
                      <TableCell className="text-right font-medium tabular-nums">{formatRupees(l.lineTotal)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
        <aside>
          <ReturnTotals totals={ret} supply={ret.supplyType} />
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
