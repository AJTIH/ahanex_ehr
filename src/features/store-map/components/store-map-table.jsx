"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { STORE_MAP_PATH } from "../constants/store-map-constants";

const dash = <span className="text-muted-foreground">—</span>;

// rows: one per module — { moduleCode, label, stores: [{ departmentId, departmentName, isDefault }] }.
// The view/edit pencil is always there; the edit page itself is read-only without the Edit right.
export function StoreMapTable({ rows, canEdit }) {
  const columns = [
    { accessorKey: "label", header: "Module", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
    {
      id: "stores",
      header: "Stores",
      accessorFn: (row) => row.stores.map((s) => s.departmentName).join(", "),
      cell: ({ row }) =>
        row.original.stores.length === 0 ? (
          <span className="text-muted-foreground">No store mapped yet</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {row.original.stores.map((s) => (
              <Badge key={s.departmentId} variant={s.isDefault ? "default" : "outline"}>
                {s.departmentName}
              </Badge>
            ))}
          </div>
        ),
    },
    {
      id: "default",
      header: "Default store",
      meta: { hideBelow: "sm" },
      accessorFn: (row) => row.stores.find((s) => s.isDefault)?.departmentName ?? "",
      cell: ({ getValue }) => getValue() || dash,
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end gap-1">
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${row.original.label}`}>
            <Link href={`${STORE_MAP_PATH}/${row.original.moduleCode}/edit`}>
              <PendingLinkIcon icon={Pencil} />
            </Link>
          </Button>
        </div>
      ),
    },
  ];
  return <DataTable columns={columns} data={rows} emptyMessage="No modules." />;
}
