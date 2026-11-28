"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { HandCoins, Pencil } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { NATURE_LABELS, TREATMENT_FLAGS } from "@/features/pay-head/constants/treatments";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];
const isActive = (row) => Boolean(Number(row.is_active));

export function PayHeadsTable({ items, canManage }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter(isActive).length, inactive: items.filter((x) => !isActive(x)).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => isActive(x) === (tab === "active"))), [items, tab]);

  const columns = [
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              <HandCoins className="size-4" />
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.name}</span>
            <span className="truncate text-xs text-muted-foreground sm:hidden">{row.original.earn_type_name}</span>
          </div>
        </div>
      ),
    },
    {
      accessorKey: "earn_type_name",
      header: "Earn type",
      meta: { hideBelow: "sm" },
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <span>{row.original.earn_type_name}</span>
          {row.original.kind === "DEDUCTION" && <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Deduction</Badge>}
        </div>
      ),
    },
    { accessorKey: "nature", header: "Nature", meta: { hideBelow: "md" }, cell: ({ getValue }) => <span>{NATURE_LABELS[getValue()] ?? getValue()}</span> },
    {
      id: "treatment",
      header: "Counts toward",
      enableSorting: false,
      meta: { hideBelow: "md" },
      cell: ({ row }) => {
        const set = TREATMENT_FLAGS.filter((flag) => Number(row.original[flag.column]));
        if (set.length === 0) return <span className="text-muted-foreground">—</span>;
        return (
          <div className="flex flex-wrap gap-1">
            {set.map((flag) => (
              <Badge key={flag.key} variant="outline" className="border-transparent bg-muted text-foreground">{flag.short}</Badge>
            ))}
          </div>
        );
      },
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
            <Link href={`/settings/hrm/pay-heads/${row.original.id}/edit`}>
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
        searchPlaceholder="Search pay heads..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No pay heads yet — add one to get started." : `No ${tab} pay heads.`}
      />
    </div>
  );
}
