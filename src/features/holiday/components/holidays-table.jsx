"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { CalendarDays, Pencil } from "lucide-react";
import { HOLIDAY_TYPE_LABELS, weekdayOf } from "@/features/holiday/constants/holiday-constants";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { HolidayOrganizationsDialog } from "./holiday-organizations-dialog";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];
const isActive = (row) => Boolean(Number(row.is_active));

export function HolidaysTable({ items, year, canManage }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter(isActive).length, inactive: items.filter((x) => !isActive(x)).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => isActive(x) === (tab === "active"))), [items, tab]);

  const columns = [
    { accessorKey: "holiday_date", header: "Date", cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span> },
    { id: "weekday", header: "Weekday", cell: ({ row }) => weekdayOf(row.original.holiday_date) },
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              <CalendarDays className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="truncate font-medium">{row.original.name}</span>
        </div>
      ),
    },
    { accessorKey: "holiday_type", header: "Type", cell: ({ getValue }) => HOLIDAY_TYPE_LABELS[getValue()] ?? getValue() },
    {
      id: "institutions",
      header: "Institutions",
      cell: ({ row }) => {
        const names = row.original.institution_names ?? [];
        if (names.length === 0) return <span className="text-muted-foreground">All institutions</span>;
        // A long list shows the first two names and a count; the full list is in the tooltip.
        const text = names.length <= 2 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
        return (
          <span className="block max-w-64 truncate" title={names.join(", ")}>
            {text}
          </span>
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
        <div className="flex items-center justify-end gap-1">
          <HolidayOrganizationsDialog holiday={{ id: row.original.id, name: row.original.name }} canManage={canManage} />
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canManage ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`/settings/hrm/holidays/${row.original.id}/edit`}>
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
        searchPlaceholder="Search holidays..."
        pageSize={10}
        emptyMessage={tab === "all" ? `No holidays in ${year} yet — add one to get started.` : `No ${tab} holidays in ${year}.`}
      />
    </div>
  );
}
