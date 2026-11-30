import { forbidden } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { receiptService } from "@/features/inventory/services/receiptService";
import { ReceiptScreen } from "../components/receipt-screen";

export const metadata = { title: "Purchase receipts — Ahanex" };

// The purchase receipt desk (stock received from a supplier), then the receipts of the last 30 days.
export default async function ReceiptsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.RECEIPT.ACCESS"); // this page
  const canAdd = holdsAnywhere(actor, "INV.RECEIPT.ADD");
  const canView = holdsAnywhere(actor, "INV.RECEIPT.VIEW");
  if (!canAdd && !canView) forbidden();
  const [options, receipts] = await Promise.all([canAdd ? receiptService.formOptions(actor) : Promise.resolve(null), canView ? receiptService.listRecent(actor) : Promise.resolve(null)]);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Purchase receipts</h1>
        <p className="text-sm text-muted-foreground">Receive stock against a supplier&apos;s invoice, batch by batch. Stock and the stock ledger are updated when you save.</p>
      </header>
      {options && <ReceiptScreen options={options} />}
      {receipts && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Receipts, last 30 days</CardTitle>
            <span className="ml-auto text-sm text-muted-foreground">
              {receipts.length} {receipts.length === 1 ? "receipt" : "receipts"}
            </span>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Receipt</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead className="max-sm:hidden">Invoice</TableHead>
                  <TableHead className="max-md:hidden">Received</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receipts.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      No receipts in the last 30 days.
                    </TableCell>
                  </TableRow>
                )}
                {receipts.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.receiptNo}</TableCell>
                    <TableCell className="font-medium">{r.supplierName}</TableCell>
                    <TableCell className="max-sm:hidden">
                      <span className="font-mono text-xs">{r.supplierInvoiceNo}</span> <Badge variant="outline">{r.invoiceDate}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground max-md:hidden">{r.receiptDate}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.lineCount}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatRupees(r.totalAmount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
