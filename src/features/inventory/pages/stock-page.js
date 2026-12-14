import { requirePagePermission, holdsAnywhere, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { toPaise, fromPaise } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { paths } from "../constants/inventory-constants";
import { StockTable } from "../components/stock-table";
import { StoreFilter } from "../components/store-filter";

export const metadata = { title: "Stock — Ahanex" };

// Current stock by item and by store and batch, with low-stock and expiry alerts, and the buttons to issue, transfer or adjust a store's batch.
// ?store=<id> shows one store.
export default async function StockPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.STOCK.ACCESS"); // the menu itself
  const query = await searchParams;
  const storeId = Number(query?.store) > 0 ? Number(query.store) : null;
  const [overview, stores] = await Promise.all([stockService.overview(actor, { departmentId: storeId }), stockService.storeOptions(actor)]); // View right checked in the service
  const departments = holdsAnywhere(actor, "INV.ISSUE.ADD") ? await stockService.issueTargets(actor) : [];
  const rights = { canIssue: holdsAnywhere(actor, "INV.ISSUE.ADD"), canAdjust: holdsAnywhere(actor, "INV.ADJUST.ADD") };
  const value = fromPaise(overview.items.reduce((t, i) => t + toPaise(i.stockValue), 0));
  const storeName = storeId ? (stores.find((s) => s.id === storeId)?.name ?? "this store") : null;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Stock</h1>
        <p className="text-sm text-muted-foreground">
          Stock on hand by item and by store and batch{storeName ? ` in ${storeName}` : " in every store"} · valued at cost {formatRupees(value)}. Every change is recorded in the stock ledger.
        </p>
      </header>
      <StoreFilter stores={stores} current={storeId} path={paths.stock} />
      <StockTable overview={overview} rights={rights} departments={departments} />
    </div>
  );
}
