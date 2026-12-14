"use client";

import { DataTable } from "@/components/common/data-table";
import { Badge } from "@/components/ui/badge";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { SURGERY_CHARGES } from "../constants/surgery-constants";
import { SurgeryRowActions } from "./surgery-row-actions";

export function SurgeriesTable({ items, canEdit }) {
  const columns = [
    { accessorKey: "code", header: "Code", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    { accessorKey: "name", header: "Name", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
    ...SURGERY_CHARGES.map((c) => ({
      accessorKey: c.key,
      header: c.label,
      meta: { align: "right", hideBelow: "md" },
      sortingFn: (a, b) => Number(a.original[c.key]) - Number(b.original[c.key]),
      cell: ({ getValue }) => formatRupees(getValue()),
    })),
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ getValue }) =>
        getValue() ? (
          <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Active</Badge>
        ) : (
          <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Inactive</Badge>
        ),
    },
    ...(canEdit ? [{ id: "actions", header: "", enableSorting: false, cell: ({ row }) => <SurgeryRowActions surgery={row.original} /> }] : []),
  ];

  return <DataTable columns={columns} data={items} searchPlaceholder="Search surgeries..." pageSize={10} emptyMessage="No surgery yet — add one to get started." />;
}
