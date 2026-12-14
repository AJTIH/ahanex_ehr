"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { NEAR_EXPIRY_DAYS, UNITS } from "../constants/inventory-constants";
import { StockMoveButton } from "./stock-move-dialog";

const unitOf = (code) => UNITS[code] ?? code;
const dash = <span className="text-muted-foreground">—</span>;

const EXPIRY_BADGE = {
  EXPIRED: <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Expired</Badge>,
  NEAR: <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Near expiry</Badge>,
};

const ITEM_STATUS = (i) =>
  i.totalQty === 0 ? (
    <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Out of stock</Badge>
  ) : i.isLow ? (
    <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Low stock</Badge>
  ) : (
    <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">In stock</Badge>
  );

// The stock screen. Items = totals per item; Low stock = items at or below their reorder level; Batches = every store's stock of a batch (one
// row per store and batch, with the Store column); Expiry = those rows that are expired or expire within the warning window.
// `overview` is stockService.overview(); `rights` = { canIssue, canAdjust }.
export function StockTable({ overview, rights, departments = [] }) {
  const [tab, setTab] = useState("items");
  const lowItems = useMemo(() => overview.items.filter((i) => i.isLow), [overview.items]);
  const expiring = useMemo(() => overview.batches.filter((b) => b.expiryState === "EXPIRED" || b.expiryState === "NEAR"), [overview.batches]);
  const tabs = [
    { value: "items", label: "Items", count: overview.items.length },
    { value: "low", label: "Low stock", count: lowItems.length },
    { value: "batches", label: "Batches", count: overview.batches.length },
    { value: "expiry", label: "Expiry", count: expiring.length },
  ];

  const itemColumns = [
    {
      accessorKey: "name",
      header: "Item",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.original.name}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">{row.original.code}</span>
        </div>
      ),
    },
    { accessorKey: "categoryName", header: "Category", meta: { hideBelow: "md" } },
    {
      accessorKey: "totalQty",
      header: "On hand",
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.totalQty} <span className="text-xs text-muted-foreground">{unitOf(row.original.unit)}</span>
        </span>
      ),
    },
    { accessorKey: "reorderLevel", header: "Reorder at", meta: { hideBelow: "md" }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() || "—"}</span> },
    { accessorKey: "stockValue", header: "Value", meta: { hideBelow: "sm" }, cell: ({ getValue }) => <span className="tabular-nums">{formatRupees(getValue())}</span> },
    { accessorKey: "nearestExpiry", header: "Nearest expiry", meta: { hideBelow: "lg" }, cell: ({ getValue }) => getValue() ?? dash },
    { id: "status", header: "Status", cell: ({ row }) => ITEM_STATUS(row.original) },
  ];

  const batchColumns = [
    {
      accessorKey: "itemName",
      header: "Item",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.original.itemName}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">{row.original.itemCode}</span>
        </div>
      ),
    },
    { accessorKey: "departmentName", header: "Store", meta: { hideBelow: "sm" } },
    { accessorKey: "batchNo", header: "Batch", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    {
      accessorKey: "expiryDate",
      header: "Expiry",
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {row.original.expiryDate ?? dash}
          {EXPIRY_BADGE[row.original.expiryState]}
        </div>
      ),
    },
    {
      accessorKey: "qtyOnHand",
      header: "On hand",
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.qtyOnHand} <span className="text-xs text-muted-foreground">{unitOf(row.original.unit)}</span>
        </span>
      ),
    },
    { accessorKey: "unitCost", header: "Cost", meta: { hideBelow: "md" }, cell: ({ getValue }) => <span className="tabular-nums">{formatRupees(getValue())}</span> },
    { accessorKey: "mrp", header: "MRP", meta: { hideBelow: "md" }, cell: ({ getValue }) => <span className="tabular-nums">{formatRupees(getValue())}</span> },
    { accessorKey: "value", header: "Value", meta: { hideBelow: "lg" }, cell: ({ getValue }) => <span className="tabular-nums">{formatRupees(getValue())}</span> },
    ...(rights.canIssue || rights.canAdjust ? [{ id: "actions", header: "", cell: ({ row }) => <div className="flex justify-end"><StockMoveButton batch={row.original} rights={rights} departments={departments} /></div> }] : []),
  ];

  const view = {
    items: { columns: itemColumns, data: overview.items, search: "Search items...", empty: "No items yet. Add items under Masters, then receive stock." },
    low: { columns: itemColumns, data: lowItems, search: "Search items...", empty: "Nothing is low on stock." },
    batches: { columns: batchColumns, data: overview.batches, search: "Search batches...", empty: "No stock on hand. Receive stock under Purchase → Goods receipts." },
    expiry: { columns: batchColumns, data: expiring, search: "Search batches...", empty: `No batch is expired or expires within ${NEAR_EXPIRY_DAYS} days.` },
  }[tab];

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          {tabs.map(({ value, label, count }) => (
            <TabsTrigger key={value} value={value}>
              {label}
              <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{count}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable key={tab} columns={view.columns} data={view.data} searchPlaceholder={view.search} pageSize={10} emptyMessage={view.empty} />
    </div>
  );
}
