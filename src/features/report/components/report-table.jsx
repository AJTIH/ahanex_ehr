"use client";

import { DataTable } from "@/components/common/data-table";
import { formatValue } from "./report-format";

// A report as a searchable, paged table. `columns` are the report's column specs ({ key, label, type }): plain data, so the page (a server
// component) can pass them down; the cells are formatted here. Money, counts and days are right-aligned.
export function ReportTable({ columns, rows, emptyMessage = "Nothing in this period." }) {
  const tableColumns = columns.map((c, index) => ({
    accessorKey: c.key,
    header: c.label,
    meta: index > 0 && !["money", "int"].includes(c.type) && c.type !== "date" ? { hideBelow: "md" } : undefined,
    cell: ({ getValue }) => {
      const text = formatValue(c.type, getValue());
      return c.type === "money" || c.type === "int" ? <span className="block text-right tabular-nums">{text}</span> : <span>{text}</span>;
    },
  }));
  return <DataTable columns={tableColumns} data={rows} searchPlaceholder="Search this report..." pageSize={15} emptyMessage={emptyMessage} />;
}
