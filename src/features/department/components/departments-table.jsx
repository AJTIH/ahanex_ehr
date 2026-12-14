"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Network, Pencil } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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

const isActive = (department) => Boolean(Number(department.is_active));

export function DepartmentsTable({ items, canManage }) {
  const [tab, setTab] = useState("all");

  const counts = useMemo(
    () => ({
      all: items.length,
      active: items.filter(isActive).length,
      inactive: items.filter((d) => !isActive(d)).length,
    }),
    [items],
  );
  const data = useMemo(
    () => (tab === "all" ? items : items.filter((d) => isActive(d) === (tab === "active"))),
    [items, tab],
  );

  const columns = [
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              <Network className="size-4" />
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.name}</span>
            <span className="truncate text-xs text-muted-foreground sm:hidden">{row.original.organization_name}</span>
          </div>
        </div>
      ),
    },
    {
      accessorKey: "code",
      header: "Code",
      meta: { hideBelow: "sm" },
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span>,
    },
    { accessorKey: "organization_name", header: "Organization", meta: { hideBelow: "sm" } },
    {
      id: "stock_role",
      header: "Store",
      meta: { hideBelow: "md" },
      cell: ({ row }) => {
        const { is_store: isStore, is_pharmacy: isPharmacy } = row.original;
        if (!Number(isStore) && !Number(isPharmacy)) return <span className="text-muted-foreground">No</span>;
        return (
          <span className="flex flex-wrap gap-1">
            {Number(isStore) ? <Badge variant="outline">Store</Badge> : null}
            {Number(isPharmacy) ? <Badge variant="outline">Pharmacy</Badge> : null}
          </span>
        );
      },
    },
    {
      accessorKey: "parent_name",
      header: "Parent",
      meta: { hideBelow: "md" },
      cell: ({ getValue }) => <span className="text-muted-foreground">{getValue() || "—"}</span>,
    },
    {
      accessorKey: "head_name",
      header: "Head",
      meta: { hideBelow: "lg" },
      cell: ({ getValue }) => <span className="text-muted-foreground">{getValue() || "—"}</span>,
    },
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
            <Link href={`/departments/${row.original.id}/edit`}>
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

      <DataTable
        columns={columns}
        data={data}
        searchPlaceholder="Search departments..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No departments yet — add one to get started." : `No ${tab} departments.`}
      />
    </div>
  );
}
