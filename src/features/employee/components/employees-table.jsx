"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil, UserPlus, UserRound } from "lucide-react";
import { flexRender } from "@tanstack/react-table";
// v9's default export has no v8-style hooks; /legacy restores them (same as components/common/data-table.jsx).
import { getCoreRowModel, useLegacyTable as useReactTable } from "@tanstack/react-table/legacy";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { termCountdown } from "@/features/employee/rules/termRules";
import { EmployeeAvatar } from "./employee-avatar";
import { EmployeeFilters } from "./employee-filters";
import { CreateLoginDialog } from "./create-login-dialog";

const COUNTDOWN_TONE = { success: "text-success", warning: "text-warning", danger: "text-destructive" };
const HIDE_BELOW = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" };

// The employee list as a TanStack table. Paging, filtering AND sorting are done by the SERVER (the list can be thousands of people):
// the table only shows the page it was given. Clicking a heading puts ?sort=&dir= in the URL (and drops ?page=), which the server
// turns into a whitelisted ORDER BY. Click again for descending, once more to clear.
export function EmployeesTable({ items, sort, filters, organizations, departments, size, filterKey, today, canOpenProfile, canEdit, canCreateLogin, loginRoles = [], emptyMessage }) {
  const [loginFor, setLoginFor] = useState(null); // the employee whose "Create login" dialog is open
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const columns = [
    { id: "employeeNo", accessorKey: "employee_no", header: "Emp No", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    {
      id: "name",
      accessorKey: "full_name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex items-center gap-2 font-medium">
          <EmployeeAvatar personId={row.original.person_id} name={row.original.full_name} documentId={row.original.photo_document_id} canOpen={canOpenProfile} />
          <span>{row.original.full_name}</span>
          {row.original.login_username && <Badge variant="outline" className="font-mono text-[10px] font-normal text-muted-foreground" title="Has a login">{row.original.login_username}</Badge>}
        </div>
      ),
    },
    {
      id: "stage",
      accessorKey: "stage",
      header: "Stage",
      meta: { hideBelow: "md" },
      cell: ({ row }) => {
        const e = row.original;
        // A fixed-term employee who works here now: how long the term has left, green to red.
        const left = e.status === "ACTIVE" ? termCountdown(e.term_end, today) : null;
        return (
          <>
            {STAGE_LABELS[e.stage]}
            {left ? <span className={`ml-1.5 text-xs font-medium ${COUNTDOWN_TONE[left.tone]}`}>({left.text})</span> : null}
          </>
        );
      },
    },
    { id: "organization", accessorKey: "organization_name", header: "Organization", meta: { hideBelow: "lg" } },
    { id: "department", accessorKey: "department_name", header: "Department", meta: { hideBelow: "sm" }, cell: ({ getValue }) => getValue() ?? "—" },
    { id: "designation", accessorKey: "designation_name", header: "Designation", meta: { hideBelow: "md" }, cell: ({ getValue }) => getValue() ?? "—" },
    {
      id: "status",
      accessorKey: "status",
      header: "Status",
      cell: ({ getValue }) =>
        getValue() === "ACTIVE" ? (
          <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            Active
          </Badge>
        ) : (
          <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            {getValue() === "CLOSED" ? "Closed" : "Left"}
          </Badge>
        ),
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {canCreateLogin && row.original.status === "ACTIVE" && !row.original.login_username && (
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Create login for ${row.original.full_name}`} title="Create login" onClick={() => setLoginFor(row.original)}>
              <UserPlus />
            </Button>
          )}
          {canOpenProfile && (
            <Button asChild variant="ghost" size="icon-sm" aria-label={`Profile of ${row.original.full_name}`}>
              <Link href={`/hr/employees/${row.original.id}/profile`}>
                <UserRound />
              </Link>
            </Button>
          )}
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${row.original.full_name}`}>
            <Link href={`/hr/employees/${row.original.id}/edit`}>
              <Pencil />
            </Link>
          </Button>
        </span>
      ),
    },
  ];

  const sorting = sort ? [{ id: sort.key, desc: sort.dir === "desc" }] : [];

  function onSortingChange(updater) {
    const next = (typeof updater === "function" ? updater(sorting) : updater)[0];
    const query = new URLSearchParams(searchParams.toString());
    query.delete("page");
    if (next) {
      query.set("sort", next.id);
      query.set("dir", next.desc ? "desc" : "asc");
    } else {
      query.delete("sort");
      query.delete("dir");
    }
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  const table = useReactTable({
    data: items,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
    state: { sorting },
    onSortingChange,
  });
  const rows = table.getRowModel().rows;

  return (
    <div id="employee-table" className="rounded-md border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const column = header.column;
                const hide = HIDE_BELOW[column.columnDef.meta?.hideBelow];
                const sorted = column.getIsSorted();
                const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <TableHead key={header.id} className={cn(hide, !column.getCanSort() && "w-10")} aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}>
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
          <EmployeeFilters key={filterKey} filters={filters} organizations={organizations} departments={departments} size={size} sort={sort} />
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
                  <TableCell key={cell.id} className={cn(HIDE_BELOW[cell.column.columnDef.meta?.hideBelow])}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {loginFor && <CreateLoginDialog key={loginFor.id} employee={loginFor} roles={loginRoles} open onOpenChange={(open) => !open && setLoginFor(null)} />}
    </div>
  );
}
