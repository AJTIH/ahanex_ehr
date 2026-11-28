"use client";

import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/common/data-table";
import { formatDateTime } from "@/lib/format-date-time";
import { StoredFileActions } from "./stored-file-actions";

function formatBytes(value) {
  const bytes = Number(value);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function StoredFilesTable({ items, viewerName, allow }) {
  const columns = [
    { accessorKey: "original_name", header: "File" },
    { accessorKey: "size_bytes", header: "Size", meta: { hideBelow: "md" }, cell: ({ getValue }) => formatBytes(getValue()) },
    {
      accessorKey: "scan_status",
      header: "Scan",
      cell: ({ row }) => (
        <div className="flex gap-1">
          <Badge variant={row.original.scan_status === "CLEAN" ? "secondary" : "destructive"}>
            {row.original.scan_status === "CLEAN" ? "Clean" : row.original.scan_status}
          </Badge>
          <Badge variant="outline" className="max-md:hidden">{row.original.scanner}</Badge>
          {row.original.sensitivity === "VIEW_ONLY" && <Badge variant="outline">View only</Badge>}
        </div>
      ),
    },
    { accessorKey: "uploaded_by_name", header: "Uploaded by", meta: { hideBelow: "lg" } },
    { accessorKey: "created_at", header: "When", meta: { hideBelow: "md" }, cell: ({ getValue }) => formatDateTime(getValue()) },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => <StoredFileActions file={row.original} viewerName={viewerName} allow={allow} />,
    },
  ];

  return <DataTable columns={columns} data={items} emptyMessage="No test files yet — upload one above." />;
}
