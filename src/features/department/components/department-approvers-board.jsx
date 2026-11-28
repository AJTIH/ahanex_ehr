"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";

// Settings -> Approvals -> Heads and incharges: who is head, incharge and acting incharge of every department now (or from a later
// date). A person, or "Head of <another department>" (Billing's head sits in Accounts). Changing a row happens on the department's own
// page (Manage), which keeps the dated history and the audit.
//   items   departmentApproverOverviewService.overview()

function People({ rows, fallback = null, empty = "Not set" }) {
  if (rows.length === 0) {
    return <span className="text-muted-foreground">{fallback ? `${fallback} (department record)` : empty}</span>;
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {rows.map((row, index) => (
        <li key={`${row.who}-${row.from}-${index}`} className="flex flex-wrap items-center gap-1.5 text-sm">
          <span>{row.who}</span>
          {row.state === "FUTURE" && (
            <Badge variant="outline" className="border-transparent bg-primary/15 text-primary">
              from {row.from}
            </Badge>
          )}
          {row.to && row.state === "IN_FORCE" && <span className="text-xs text-muted-foreground">until {row.to}</span>}
        </li>
      ))}
    </ul>
  );
}

export function DepartmentApproversBoard({ items, canManage }) {
  const data = useMemo(() => items, [items]);
  const columns = [
    {
      accessorKey: "name",
      header: "Department",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.original.name}</span>
          <span className="truncate text-xs text-muted-foreground">{row.original.organizationName}</span>
        </div>
      ),
    },
    { id: "head", header: "Head of department", cell: ({ row }) => <People rows={row.original.heads} fallback={row.original.departmentHeadName} /> },
    { id: "incharge", header: "Incharge", meta: { hideBelow: "sm" }, cell: ({ row }) => <People rows={row.original.incharges} /> },
    { id: "acting", header: "Acting incharge", meta: { hideBelow: "md" }, cell: ({ row }) => <People rows={row.original.acting} empty="—" /> },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Button asChild variant="ghost" size="sm" aria-label={`${canManage ? "Manage" : "View"} heads and incharges of ${row.original.name}`}>
            <Link href={`/department-approvers/${row.original.id}`}>
              <PendingLinkIcon icon={Pencil} />
              {canManage ? "Manage" : "View"}
            </Link>
          </Button>
        </div>
      ),
    },
  ];

  return <DataTable columns={columns} data={data} searchPlaceholder="Search departments..." pageSize={10} emptyMessage="No departments to show." />;
}
