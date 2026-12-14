import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { stockService } from "@/features/inventory/services/stockService";
import { MOVEMENT_LABELS, UNITS } from "../constants/inventory-constants";
import { LedgerFilters } from "../components/ledger-filters";

export const metadata = { title: "Stock ledger — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

const TONE = { RECEIPT: "bg-chart-2/15 text-chart-2", ADJUST_IN: "bg-chart-2/15 text-chart-2", ISSUE: "bg-chart-4/15 text-chart-4", ADJUST_OUT: "bg-chart-3/15 text-chart-3", SALE: "bg-chart-4/15 text-chart-4", SALE_RETURN: "bg-chart-2/15 text-chart-2", IP_ISSUE: "bg-chart-4/15 text-chart-4", IP_RETURN: "bg-chart-2/15 text-chart-2", TRANSFER_IN: "bg-chart-2/15 text-chart-2", TRANSFER_OUT: "bg-chart-4/15 text-chart-4", PURCHASE_RETURN: "bg-chart-3/15 text-chart-3" };

// Every movement of stock, newest first, for an item and/or a store and a date range (the last 30 days by default). The ledger is never edited.
export default async function LedgerPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.STOCK.ACCESS"); // the menu itself
  const query = await searchParams;
  const [ledger, items, stores] = await Promise.all([
    stockService.ledger(actor, { itemId: query?.itemId, departmentId: query?.departmentId, from: query?.from, to: query?.to }), // View right checked in the service
    stockService.ledgerItemOptions(actor),
    stockService.storeOptions(actor),
  ]);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Stock ledger</h1>
        <p className="text-sm text-muted-foreground">Every receipt, issue, transfer and adjustment, with the store&apos;s balance of the batch after it. It is never edited: a correction is a new entry.</p>
      </header>
      <Card size="sm">
        <CardContent>
          <LedgerFilters items={items} stores={stores} current={{ itemId: ledger.itemId, departmentId: ledger.departmentId, from: ledger.from, to: ledger.to }} />
        </CardContent>
      </Card>
      <Card size="sm">
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Item</TableHead>
                <TableHead className="max-sm:hidden">Store</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead>Movement</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead className="max-md:hidden">Reason</TableHead>
                <TableHead className="max-lg:hidden">By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledger.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                    No stock movements between {ledger.from} and {ledger.to}.
                  </TableCell>
                </TableRow>
              )}
              {ledger.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{when(r.createdAt)}</TableCell>
                  <TableCell>
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{r.itemName}</span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{r.itemCode}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground max-sm:hidden">{r.departmentName}</TableCell>
                  <TableCell className="font-mono text-xs">{r.batchNo}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`border-transparent ${TONE[r.movementType]}`}>
                      {MOVEMENT_LABELS[r.movementType]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.quantity > 0 ? `+${r.quantity}` : r.quantity} <span className="text-xs text-muted-foreground">{UNITS[r.unit] ?? r.unit}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.balanceAfter}</TableCell>
                  <TableCell className="max-w-64 truncate text-muted-foreground max-md:hidden" title={r.reason ?? undefined}>
                    {r.reason ?? (r.sourceType === "PURCHASE_RECEIPT" ? "Purchase receipt" : r.sourceType === "PHARMACY_SALE" ? "Pharmacy sale" : r.sourceType === "IP_MEDICINE" ? "IP medicine" : "")}
                  </TableCell>
                  <TableCell className="text-muted-foreground max-lg:hidden">{r.createdByName}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {ledger.rows.length >= 500 && <p className="pt-2 text-xs text-muted-foreground">Showing the latest 500 movements. Narrow the dates or choose an item to see the rest.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
