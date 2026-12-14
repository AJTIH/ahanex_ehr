"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { FileStack, Pencil } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { getClinicMaster, clinicMasterPath } from "@/features/clinic-master/constants/clinic-masters";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

const isActive = (row) => Boolean(Number(row.is_active));

export function ClinicMastersTable({ masterKey, items, canManage }) {
  const master = getClinicMaster(masterKey);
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
              <FileStack className="size-4" />
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.name}</span>
            <span className="truncate font-mono text-xs text-muted-foreground sm:hidden">{row.original.code}</span>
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
    ...(master.department
      ? [
          {
            accessorKey: "department_name",
            header: master.department.label,
            meta: { hideBelow: "sm" },
            cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">Not set</span>,
          },
        ]
      : []),
    ...(master.speciality
      ? [
          {
            accessorKey: "speciality_name",
            header: master.speciality.label,
            meta: { hideBelow: "sm" },
            cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">Not set</span>,
          },
        ]
      : []),
    ...(master.amount
      ? [
          {
            accessorKey: "amount",
            header: master.amount.header,
            meta: { hideBelow: "sm" },
            cell: ({ getValue }) => (getValue() == null ? <span className="text-muted-foreground">Not set</span> : <span className="tabular-nums">{Number(getValue())}</span>),
          },
        ]
      : []),
    ...(master.choice
      ? [
          {
            accessorKey: "choice",
            header: master.choice.header,
            meta: { hideBelow: "sm" },
            cell: ({ getValue }) => <span className="font-medium">{master.choice.options.find((o) => o.value === getValue())?.label ?? "—"}</span>,
          },
        ]
      : []),
    ...(master.flag
      ? [
          {
            accessorKey: "flag",
            header: master.flag.header,
            meta: { hideBelow: "sm" },
            cell: ({ getValue }) => (Number(getValue()) ? <span className="font-medium">Yes</span> : <span className="text-muted-foreground">No</span>),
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
            <Link href={`${clinicMasterPath(master)}/${row.original.id}/edit`}>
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
        searchPlaceholder={`Search ${master.plural}...`}
        pageSize={10}
        emptyMessage={tab === "all" ? `No ${master.plural} yet — add one to get started.` : `No ${tab} ${master.plural}.`}
      />
    </div>
  );
}
