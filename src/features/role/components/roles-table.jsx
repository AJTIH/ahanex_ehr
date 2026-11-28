"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pencil, ShieldCheck } from "lucide-react";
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

const isActive = (role) => Boolean(Number(role.is_active));

export function RolesTable({ items, canManage }) {
  const [tab, setTab] = useState("all");

  const counts = useMemo(
    () => ({
      all: items.length,
      active: items.filter(isActive).length,
      inactive: items.filter((role) => !isActive(role)).length,
    }),
    [items],
  );
  const data = useMemo(
    () => (tab === "all" ? items : items.filter((role) => isActive(role) === (tab === "active"))),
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
              <ShieldCheck className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="truncate font-medium">{row.original.name}</span>
        </div>
      ),
    },
    {
      accessorKey: "code",
      header: "Code",
      meta: { hideBelow: "sm" },
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span>,
    },
    {
      accessorKey: "description",
      header: "Description",
      meta: { hideBelow: "lg" },
      cell: ({ getValue }) => <span className="text-muted-foreground">{getValue() || "—"}</span>,
    },
    {
      accessorKey: "permission_count",
      header: "Permissions",
      cell: ({ getValue }) => (
        <Badge variant="secondary" className="font-normal tabular-nums">
          {getValue()}
        </Badge>
      ),
    },
    { accessorKey: "user_count", header: "Users", meta: { hideBelow: "md" } },
    {
      accessorKey: "is_active",
      header: "Status",
      cell: ({ row }) => (
        <div className="flex gap-1">
          {isActive(row.original) ? (
            <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">
              <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
              Active
            </Badge>
          ) : (
            <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
              <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
              Inactive
            </Badge>
          )}
          {Boolean(row.original.is_system) && <Badge variant="outline">System</Badge>}
        </div>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canManage ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`/roles/${row.original.id}/edit`}>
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
        searchPlaceholder="Search roles..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No roles yet." : `No ${tab} roles.`}
      />
    </div>
  );
}
