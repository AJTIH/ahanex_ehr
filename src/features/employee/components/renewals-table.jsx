"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil } from "lucide-react";
import { flexRender } from "@tanstack/react-table";
// v9's default export has no v8-style hooks; /legacy restores them (same as components/common/data-table.jsx).
import { getCoreRowModel, getSortedRowModel, useLegacyTable as useReactTable } from "@tanstack/react-table/legacy";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { ScheduledTermLabel } from "./scheduled-term-label";
import { IssueTermDialog } from "./issue-term-dialog";

const HIDE_BELOW = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" };

// The Renewals list as a TanStack table. The SERVER pages the list (the <Pager> under it); the table sorts the page it was given.
// Default order is the server's: soonest term end first.
// `approvalRequired`: the "Approval required" switch of Contract renewal. `requests` maps an employee id to its open approval request ({ requestNo }).
export function RenewalsTable({ items, categories, canIssue, autoRenewEnabled, today, approvalRequired = false, requests = {}, emptyMessage = "Nothing is due for renewal or conversion." }) {
  const [sorting, setSorting] = useState([]);

  const columns = [
    { id: "employeeNo", accessorKey: "employee_no", header: "Emp No", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    { id: "name", accessorKey: "full_name", header: "Name", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
    { id: "stage", accessorFn: (e) => STAGE_LABELS[e.stage] ?? e.stage, header: "Stage", meta: { hideBelow: "md" } },
    { id: "termEnd", accessorKey: "term_end", header: "Ends on", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    {
      id: "daysLeft",
      accessorKey: "daysLeft",
      header: "Days left",
      cell: ({ getValue }) => {
        const days = getValue();
        return days < 0 ? (
          <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">{-days} days overdue</Badge>
        ) : (
          <Badge variant="outline" className="border-transparent bg-muted text-foreground">{days} days</Badge>
        );
      },
    },
    {
      id: "decision",
      header: () => <span className="block text-right">Decision</span>,
      enableSorting: false,
      cell: ({ row }) => {
        const e = row.original;
        return (
          <div className="flex items-center justify-end gap-2">
            {e.scheduled?.status === "PENDING" ? (
              <ScheduledTermLabel scheduled={e.scheduled} canCancel={canIssue} autoRenewEnabled={autoRenewEnabled} today={today} />
            ) : (
              <>
                {e.scheduled?.status === "FAILED" && <ScheduledTermLabel scheduled={e.scheduled} canCancel={canIssue} />}
                {requests[e.id] ? (
                  <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">Waiting for approval · request {requests[e.id].requestNo}</Badge>
                ) : canIssue ? (
                  <IssueTermDialog employee={e} categories={categories} autoRenewEnabled={autoRenewEnabled} approvalRequired={approvalRequired} />
                ) : (
                  <span className="text-xs text-muted-foreground">View only</span>
                )}
              </>
            )}
            <Button asChild variant="ghost" size="icon-sm" aria-label={`Open ${e.full_name}`}>
              <Link href={`/hr/employees/${e.id}/edit`}>
                <Pencil />
              </Link>
            </Button>
          </div>
        );
      },
    },
  ];

  const table = useReactTable({
    data: items,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    state: { sorting },
    onSortingChange: setSorting,
  });
  const rows = table.getRowModel().rows;

  return (
    <div id="renewals-table" className="rounded-md border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const column = header.column;
                const sorted = column.getIsSorted();
                const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <TableHead key={header.id} className={HIDE_BELOW[column.columnDef.meta?.hideBelow]} aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}>
                    {column.getCanSort() ? (
                      <button type="button" onClick={column.getToggleSortingHandler()} className="flex min-h-8 cursor-pointer items-center gap-1 select-none hover:text-foreground">
                        {flexRender(column.columnDef.header, header.getContext())}
                        <SortIcon className={cn("size-3.5", sorted ? "opacity-100" : "opacity-40")} />
                      </button>
                    ) : (
                      flexRender(column.columnDef.header, header.getContext())
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {emptyMessage}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id} className={HIDE_BELOW[cell.column.columnDef.meta?.hideBelow]}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
