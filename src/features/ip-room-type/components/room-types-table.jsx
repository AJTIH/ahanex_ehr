"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

export function RoomTypesTable({ items, canEdit }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter((t) => t.isActive).length, inactive: items.filter((t) => !t.isActive).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((t) => t.isActive === (tab === "active"))), [items, tab]);

  const columns = [
    { accessorKey: "name", header: "Room type", cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
    { accessorKey: "code", header: "Code", meta: { hideBelow: "sm" }, cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    { accessorKey: "shortName", header: "Short name", meta: { hideBelow: "md" } },
    { accessorKey: "isIcu", header: "ICU", meta: { hideBelow: "md" }, cell: ({ getValue }) => (getValue() ? <Badge variant="secondary">ICU</Badge> : <span className="text-muted-foreground">—</span>) },
    { accessorKey: "bedCount", header: "Beds", cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span> },
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ getValue }) =>
        getValue() ? (
          <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            Active
          </Badge>
        ) : (
          <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            Inactive
          </Badge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`/settings/ip/room-types/${row.original.id}/edit`}>
              <PendingLinkIcon icon={Pencil} />
            </Link>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          {TABS.map(({ value, label }) => (
            <TabsTrigger key={value} value={value}>
              {label}
              <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{counts[value]}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable columns={columns} data={data} searchPlaceholder="Search room types..." pageSize={10} emptyMessage={tab === "all" ? "No room types yet — add one to get started." : `No ${tab} room types.`} />
    </div>
  );
}
