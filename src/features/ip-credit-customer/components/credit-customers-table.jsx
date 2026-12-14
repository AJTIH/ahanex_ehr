"use client";

import { DataTable } from "@/components/common/data-table";
import { Badge } from "@/components/ui/badge";
import { TYPE_LABEL } from "../constants/credit-customer-constants";
import { CreditCustomerRowActions } from "./credit-customer-row-actions";

export function CreditCustomersTable({ items, canEdit }) {
  const columns = [
    { accessorKey: "code", header: "Code", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    { accessorKey: "name", header: "Name", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
    { accessorKey: "customerType", header: "Type", cell: ({ getValue }) => TYPE_LABEL[getValue()] ?? getValue() },
    { accessorKey: "contactPerson", header: "Contact", meta: { hideBelow: "md" }, cell: ({ getValue }) => getValue() ?? "—" },
    { accessorKey: "phone", header: "Phone", meta: { hideBelow: "md" }, cell: ({ getValue }) => getValue() ?? "—" },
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
    ...(canEdit ? [{ id: "actions", header: "", enableSorting: false, cell: ({ row }) => <CreditCustomerRowActions customer={row.original} /> }] : []),
  ];

  return <DataTable columns={columns} data={items} searchPlaceholder="Search credit customers..." pageSize={10} emptyMessage="No credit customer yet — add one to get started." />;
}
