"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BadgeCheck, Pencil } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];
const isActive = (row) => Boolean(Number(row.is_active));
const yesNo = (value) => (Number(value) ? <span className="font-medium">Yes</span> : <span className="text-muted-foreground">No</span>);

export function EmploymentCategoriesTable({ items, canManage }) {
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
              <BadgeCheck className="size-4" />
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.name}</span>
            <span className="truncate text-xs text-muted-foreground sm:hidden">{STAGE_LABELS[row.original.stage]}</span>
          </div>
        </div>
      ),
    },
    { accessorKey: "stage", header: "Stage", meta: { hideBelow: "sm" }, cell: ({ getValue }) => <span>{STAGE_LABELS[getValue()]}</span> },
    {
      accessorKey: "term_months",
      header: "Term",
      meta: { hideBelow: "sm" },
      cell: ({ row }) => (row.original.term_months === null ? <span className="text-muted-foreground">No end</span> : <span>{row.original.term_months} months</span>),
    },
    { accessorKey: "has_probation", header: "Probation", meta: { hideBelow: "md" }, cell: ({ getValue }) => yesNo(getValue()) },
    { accessorKey: "is_pf_esi_eligible", header: "PF / ESI", meta: { hideBelow: "md" }, cell: ({ getValue }) => yesNo(getValue()) },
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
            <Link href={`/settings/hrm/categories/${row.original.id}/edit`}>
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
        searchPlaceholder="Search employment categories..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No employment categories yet — add one to get started." : `No ${tab} employment categories.`}
      />
    </div>
  );
}
