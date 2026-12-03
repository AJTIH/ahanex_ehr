import { requirePagePermission, holdsAnywhere, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { toPaise, fromPaise } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { StockTable } from "../components/stock-table";

export const metadata = { title: "Stock — Ahanex" };

// Current batch-wise stock with low-stock and expiry alerts, and the buttons to issue or adjust a batch.
export default async function StockPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.STOCK.ACCESS"); // the menu itself
  const overview = await stockService.overview(actor); // View right checked in the service
  const departments = holdsAnywhere(actor, "INV.ISSUE.ADD") ? await stockService.issueTargets(actor) : [];
  const rights = { canIssue: holdsAnywhere(actor, "INV.ISSUE.ADD"), canAdjust: holdsAnywhere(actor, "INV.ADJUST.ADD") };
  const value = fromPaise(overview.items.reduce((t, i) => t + toPaise(i.stockValue), 0));

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Stock</h1>
        <p className="text-sm text-muted-foreground">
          Stock on hand by item and by batch · valued at cost {formatRupees(value)}. Every change is recorded in the stock ledger.
        </p>
      </header>
      <StockTable overview={overview} rights={rights} departments={departments} />
    </div>
  );
}
