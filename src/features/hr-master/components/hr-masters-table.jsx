"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ListChecks, Pencil } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { HR_MASTER_LIST_LIMIT, getHrMaster, hrMasterPath } from "@/features/hr-master/constants/hr-masters";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

const isActive = (row) => Boolean(Number(row.is_active));

export function HrMastersTable({ masterKey, items, canManage }) {
  const master = getHrMaster(masterKey);
  const [tab, setTab] = useState("all");

  const counts = useMemo(
    () => ({
      all: items.length,
      active: items.filter(isActive).length,
      inactive: items.filter((x) => !isActive(x)).length,
    }),
    [items],
  );
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => isActive(x) === (tab === "active"))), [items, tab]);

  const columns = [
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              <ListChecks className="size-4" />
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.name}</span>
            {master.parent && <span className="truncate text-xs text-muted-foreground sm:hidden">{row.original.parent_name}</span>}
          </div>
        </div>
      ),
    },
    ...(master.parent
      ? [{ accessorKey: "parent_name", header: master.parent.label, meta: { hideBelow: "sm" }, cell: ({ getValue }) => <span>{getValue()}</span> }]
      : []),
    ...(master.extra
      ? [
          {
            accessorKey: "extra",
            header: master.extra.header,
            meta: { hideBelow: "sm" },
            cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() ?? "—"}</span>,
          },
        ]
      : []),
    {
      accessorKey: "is_active",
      header: "Status",
      cell: ({ row }) =>
        isActive(row.original) ? (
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
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canManage ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`${hrMasterPath(master)}/${row.original.id}/edit`}>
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

      {items.length >= HR_MASTER_LIST_LIMIT && (
        <p role="status" className="text-sm text-muted-foreground">
          Showing the first {HR_MASTER_LIST_LIMIT.toLocaleString("en-IN")} rows. Use the search box to find the one you need.
        </p>
      )}

      <DataTable
        columns={columns}
        data={data}
        searchPlaceholder={`Search ${master.plural}...`}
        pageSize={10}
        emptyMessage={tab === "all" ? `No ${master.plural} yet — add one to get started.` : `No ${tab} ${master.plural}.`}
      />
    </div>
  );
}
