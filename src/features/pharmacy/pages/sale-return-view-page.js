import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { RETURN_RIGHTS, paths } from "../constants/pharmacy-constants";
import { SaleReturnTotals } from "../components/sale-return-totals";
import { pharmacyReturnRights } from "./pharmacy-return-rights";

export const metadata = { title: "Sale return — Ahanex" };

// One sale return (credit note): the header, every batch brought back (quantity, credit, tax), the totals with the round-off and the money given
// back at once. A return is never edited.
export default async function SaleReturnViewPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, RETURN_RIGHTS.ACCESS); // this page
  let found;
  try {
    found = await pharmacySaleReturnService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "SALE_RETURN_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { saleReturn: ret, lines } = found;
  const rights = pharmacyReturnRights(actor);
  const refunded = Number(ret.refundedAmount) > 0;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
            <Link href={paths.returns}>
              <ArrowLeft /> Sale returns
            </Link>
          </Button>
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Credit note <span className="font-mono">{ret.returnNo}</span>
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
                <Fact label="Patient" value={ret.partyName} />
                <Fact label="UHID" value={ret.uhid ?? "Counter sale"} />
                <div className="flex gap-2">
                  <dt className="w-32 shrink-0 text-muted-foreground">Sale</dt>
                  <dd className="min-w-0 font-medium">
                    <Link href={paths.saleView(ret.saleId)} className="font-mono hover:underline">
                      {ret.saleNo}
                    </Link>
                  </dd>
                </div>
                <Fact label="Sold on" value={ret.saleDate} />
                <Fact label="Returned on" value={ret.returnDate} />
                <Fact label="Store" value={ret.departmentName} />
                <Fact label="Tax" value="Same state: CGST and SGST" />
                <Fact label="Created by" value={ret.createdByName ?? "—"} />
                <Fact label="Money back" value={refunded ? `${formatRupees(ret.refundedAmount)} refunded at the time` : "Not refunded with the return"} />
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
                    <TableHead className="text-right max-md:hidden">Sold</TableHead>
                    <TableHead className="max-lg:hidden">GST</TableHead>
                    <TableHead className="text-right max-md:hidden">Taxable</TableHead>
                    <TableHead className="text-right max-lg:hidden">CGST</TableHead>
                    <TableHead className="text-right max-lg:hidden">SGST</TableHead>
                    <TableHead className="text-right">Credit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="tabular-nums text-muted-foreground">{l.lineNo}</TableCell>
                      <TableCell>
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-medium">{l.itemName}</span>
                          <span className="truncate font-mono text-xs text-muted-foreground">{l.itemCode}</span>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{l.batchNo}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{l.soldQuantity}</TableCell>
                      <TableCell className="max-lg:hidden">{gstRateLabel(l.gstRate)}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(l.taxableAmount)}</TableCell>
                      <TableCell className="text-right tabular-nums max-lg:hidden">{formatRupees(l.cgstAmount)}</TableCell>
                      <TableCell className="text-right tabular-nums max-lg:hidden">{formatRupees(l.sgstAmount)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatRupees(l.lineTotal)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
        <aside>
          <SaleReturnTotals totals={ret} />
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
