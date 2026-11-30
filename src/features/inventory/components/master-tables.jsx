"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { DeactivateButton } from "@/features/procedure/components/deactivate-button";
import { StatusBadge } from "@/features/procedure/components/status-badge";
import { deactivateItemAction, deactivateSupplierAction } from "../actions/inventory-actions";
import { UNITS, paths } from "../constants/inventory-constants";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

// The Active / Inactive tabs and the search table both masters share. `columns` are TanStack columns; `plural` words the empty message.
function MasterTable({ items, columns, plural, searchPlaceholder }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter((x) => x.isActive).length, inactive: items.filter((x) => !x.isActive).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => x.isActive === (tab === "active"))), [items, tab]);
  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          {TABS.map(({ value, label }) => (
            <TabsTrigger key={value} value={value}>
              {label}
              <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{counts[value]}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable columns={columns} data={data} searchPlaceholder={searchPlaceholder} pageSize={10} emptyMessage={tab === "all" ? `No ${plural} yet — add one to get started.` : `No ${tab} ${plural}.`} />
    </div>
  );
}

// The pencil (edit or view) and the red bin (deactivate) at the end of a row.
function RowButtons({ href, row, canEdit, entity, action }) {
  return (
    <div className="flex justify-end gap-1">
      <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${row.name}`}>
        <Link href={href}>
          <PendingLinkIcon icon={Pencil} />
        </Link>
      </Button>
      {canEdit && row.isActive && <DeactivateButton id={row.id} name={row.name} entity={entity} action={action} />}
    </div>
  );
}

const nameCell = ({ row }) => (
  <div className="flex min-w-0 flex-col">
    <span className="truncate font-medium">{row.original.name}</span>
    <span className="truncate font-mono text-xs text-muted-foreground">{row.original.code}</span>
  </div>
);

export function ItemsTable({ items, canEdit }) {
  const columns = [
    { accessorKey: "name", header: "Item", cell: nameCell },
    { accessorKey: "categoryName", header: "Category", meta: { hideBelow: "sm" } },
    { accessorKey: "unit", header: "Unit", meta: { hideBelow: "md" }, cell: ({ getValue }) => UNITS[getValue()] ?? getValue() },
    { accessorKey: "reorderLevel", header: "Reorder at", meta: { hideBelow: "md" }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() || "—"}</span> },
    { accessorKey: "trackExpiry", header: "Expiry", meta: { hideBelow: "lg" }, cell: ({ getValue }) => (getValue() ? "Tracked" : <span className="text-muted-foreground">No</span>) },
    { accessorKey: "isActive", header: "Status", cell: ({ row }) => <StatusBadge active={row.original.isActive} /> },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => <RowButtons href={`${paths.items}/${row.original.id}/edit`} row={row.original} canEdit={canEdit} entity="item" action={deactivateItemAction} />,
    },
  ];
  return <MasterTable items={items} columns={columns} plural="items" searchPlaceholder="Search items..." />;
}

export function SuppliersTable({ items, canEdit }) {
  const columns = [
    { accessorKey: "name", header: "Supplier", cell: nameCell },
    { accessorKey: "contactName", header: "Contact", meta: { hideBelow: "sm" }, cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">—</span> },
    { accessorKey: "mobileNo", header: "Mobile", meta: { hideBelow: "md" }, cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">—</span> },
    { accessorKey: "isActive", header: "Status", cell: ({ row }) => <StatusBadge active={row.original.isActive} /> },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => <RowButtons href={`${paths.suppliers}/${row.original.id}/edit`} row={row.original} canEdit={canEdit} entity="supplier" action={deactivateSupplierAction} />,
    },
  ];
  return <MasterTable items={items} columns={columns} plural="suppliers" searchPlaceholder="Search suppliers..." />;
}
