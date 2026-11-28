"use client";

import Link from "next/link";
import { DataTable } from "@/components/common/data-table";
import { Progress } from "@/components/ui/progress";

const columns = [
  { accessorKey: "employeeNo", header: "Emp No", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
  {
    accessorKey: "name",
    header: "Name",
    cell: ({ row }) => (
      <Link href={`/hr/employees/${row.original.employeeId}/profile`} className="font-medium hover:underline">
        {row.original.name}
      </Link>
    ),
  },
  {
    accessorKey: "percent",
    header: "Completion",
    cell: ({ row }) => (
      <div className="flex min-w-40 items-center gap-2">
        <Progress value={row.original.percent} aria-label={`${row.original.name} profile completion`} className="h-1.5 flex-1" />
        <span className="w-10 text-right text-sm tabular-nums">{row.original.percent}%</span>
      </div>
    ),
  },
  { accessorKey: "enteredBy", header: "Entered by", meta: { hideBelow: "md" } },
];

// Sorting, search and paging run in the browser over the whole (scope-limited) list of incomplete profiles.
export function ProfilesToCompleteTable({ rows }) {
  return <DataTable columns={columns} data={rows} rowHref={(row) => `/hr/employees/${row.employeeId}/profile`} pageSize={10} searchPlaceholder="Search name or Emp No…" emptyMessage="Every profile is complete." />;
}
