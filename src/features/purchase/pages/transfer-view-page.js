import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { stockTransferService } from "@/features/purchase/services/stockTransferService";
import { paths } from "../constants/purchase-constants";
import { transferRights } from "./transfer-rights";

export const metadata = { title: "Stock transfer — Ahanex" };

// One stock transfer: the header and every batch moved. A transfer is never edited. No tax: stock moves inside the clinic.
export default async function TransferViewPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.TRANSFER.ACCESS"); // this page
  let found;
  try {
    found = await stockTransferService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "STOCK_TRANSFER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { transfer, lines } = found;
  const rights = transferRights(actor);
  const units = lines.reduce((t, l) => t + l.quantity, 0);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
            <Link href={paths.transfers}>
              <ArrowLeft /> Stock transfers
            </Link>
          </Button>
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Transfer <span className="font-mono">{transfer.transferNo}</span>
          </h1>
        </div>
        {rights.canPrint && (
          <Button asChild variant="outline">
            <Link href={paths.transferPrint(transfer.id)}>
              <Printer /> Print
            </Link>
          </Button>
        )}
      </header>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Transfer</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <Fact label="From store" value={`${transfer.fromDepartmentName} (${transfer.fromDepartmentCode})`} />
            <Fact label="To store" value={`${transfer.toDepartmentName} (${transfer.toDepartmentCode})`} />
            <Fact label="Transferred on" value={transfer.transferDate} />
            <Fact label="Created by" value={transfer.createdByName ?? "—"} />
            <Fact label="Lines" value={`${lines.length} (${units} ${units === 1 ? "unit" : "units"})`} />
            <Fact label="Reason" value={transfer.reason ?? "Not given"} />
          </dl>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Batches moved</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead className="max-sm:hidden">Expiry</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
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
                  <TableCell className="tabular-nums max-sm:hidden">{l.expiryDate ?? "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {l.quantity} {l.unit}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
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
