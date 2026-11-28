"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { flexRender } from "@tanstack/react-table";
// @tanstack/react-table v9's default export dropped the v8 hooks API (useReactTable,
// getCoreRowModel, ...) in favor of a new useTable() shape — the `/legacy` subpath restores the
// v8-compatible API this component (and doc/development/ui-standard.md §9's example) are written
// against. flexRender is unaffected and still comes from the main export above.
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useLegacyTable as useReactTable,
} from "@tanstack/react-table/legacy";
import { ArrowUpDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { cn } from "cn";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

// Shared table renderer for every list page — TanStack Table drives sorting/filter/pagination
// state, shadcn's Table primitives keep the markup/styling consistent with the rest of the app.
// See doc/development/ui-standard.md §9.
//
// `searchPlaceholder` turns on a global text search box above the table (matches across every
// column's rendered value). `pageSize` turns on pagination + a scrollable, sticky-header body —
// omit it to keep the old unpaginated behavior for a small/fixed list.
// Column `meta.hideBelow: "md" | "lg"` hides low-priority columns on narrow screens.
const HIDE_BELOW = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" };

export function DataTable({
  columns,
  data,
  emptyMessage = "No records yet.",
  searchPlaceholder,
  pageSize,
  toolbar,
  rowHref, // (rowData) => url: makes the whole row open that page (links and buttons inside the row keep their own action)
}) {
  const router = useRouter();
  const [globalFilter, setGlobalFilter] = useState("");

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    ...(searchPlaceholder ? { getFilteredRowModel: getFilteredRowModel(), onGlobalFilterChange: setGlobalFilter, state: { globalFilter } } : {}),
    ...(pageSize ? { getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageSize } } } : {}),
  });

  const hasToolbar = Boolean(searchPlaceholder) || Boolean(toolbar);

  if (data.length === 0 && !hasToolbar) {
    return <p className="text-sm text-muted-foreground">{emptyMessage}</p>;
  }

  const rows = table.getRowModel().rows;

  return (
    <div className="flex flex-col gap-3">
      {hasToolbar && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {searchPlaceholder && (
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={globalFilter}
                onChange={(event) => setGlobalFilter(event.target.value)}
                placeholder={searchPlaceholder}
                className="pl-8"
              />
            </div>
          )}
          {/* Own wrapper so `toolbar` is a single child, not a sibling in a children array — it's
              usually an element created in a Server Component page, which reaches this client
              component as a lazy reference that React's key validation never marks, so as an
              array sibling it triggers a false "unique key prop" warning. `contents` keeps the
              wrapper out of the flex layout. */}
          {toolbar && <div className="contents">{toolbar}</div>}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      ) : (
        <div className={cn("overflow-x-auto", pageSize && "max-h-[60dvh] overflow-y-auto rounded-md border")}>
          <Table>
            <TableHeader className={cn(pageSize && "sticky top-0 z-10 bg-card")}>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id} className="hover:bg-transparent">
                  {headerGroup.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const alignRight = header.column.columnDef.meta?.align === "right";
                    return (
                      <TableHead key={header.id} className={cn("text-muted-foreground", alignRight && "text-right", HIDE_BELOW[header.column.columnDef.meta?.hideBelow])}>
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className={cn("flex min-h-8 cursor-pointer items-center gap-1 select-none hover:text-foreground", alignRight && "ml-auto")}
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            <ArrowUpDown
                              className={cn(
                                "h-3.5 w-3.5",
                                header.column.getIsSorted() ? "opacity-100" : "opacity-40"
                              )}
                            />
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  className={cn(rowHref && "cursor-pointer")}
                  onClick={rowHref ? (event) => { if (!event.target.closest("a, button")) router.push(rowHref(row.original)); } : undefined}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className={cn(cell.column.columnDef.meta?.align === "right" && "text-right tabular-nums", HIDE_BELOW[cell.column.columnDef.meta?.hideBelow])}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pageSize && rows.length > 0 && (
        <div className="flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>
            Page {table.getState().pagination.pageIndex + 1} of {Math.max(table.getPageCount(), 1)} ·{" "}
            {table.getFilteredRowModel().rows.length} row
            {table.getFilteredRowModel().rows.length === 1 ? "" : "s"}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              aria-label="Previous page"
            >
              <ChevronLeft />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              aria-label="Next page"
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
