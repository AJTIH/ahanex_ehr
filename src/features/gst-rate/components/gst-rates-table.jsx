"use client";

import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/common/data-table";
import { StatusBadge } from "@/features/procedure/components/status-badge";
import { gstRateLabel, isRateInForce } from "../rules/gst-rate-rules";
import { GstRateRowActions } from "./gst-rate-row-actions";

const dash = <span className="text-muted-foreground">—</span>;

// items: the rows of gstRateService.list. today: the clinic's date, to mark a rate that is switched on but outside its dates.
export function GstRatesTable({ items, canEdit, today }) {
  const columns = [
    { accessorKey: "rate", header: "Rate", cell: ({ getValue }) => <span className="font-medium tabular-nums">{gstRateLabel(getValue())}</span> },
    { accessorKey: "effectiveFrom", header: "Applies from", meta: { hideBelow: "sm" }, cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span> },
    { accessorKey: "effectiveTo", header: "Ends on", meta: { hideBelow: "sm" }, cell: ({ getValue }) => (getValue() ? <span className="tabular-nums">{getValue()}</span> : dash) },
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge active={row.original.isActive} />
          {row.original.isActive && !isRateInForce(row.original, today) && <Badge variant="outline">Not in force today</Badge>}
        </div>
      ),
    },
    { id: "actions", header: "", cell: ({ row }) => <GstRateRowActions row={row.original} canEdit={canEdit} /> },
  ];
  return <DataTable columns={columns} data={items} searchPlaceholder="Search rates..." pageSize={10} emptyMessage="No GST rates yet — add one to get started." />;
}
