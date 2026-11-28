"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlarmClock, Pencil } from "lucide-react";
import { SHIFT_KIND_LABELS } from "@/features/shift/constants/shift-constants";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { ShiftDepartmentsDialog } from "./shift-departments-dialog";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];
const isActive = (row) => Boolean(Number(row.is_active));
const yesNo = (value) => (Boolean(Number(value)) ? "Yes" : "No");
const timesOf = (row) => (row.kind === "WORK" && row.start_time && row.end_time ? `${row.start_time} – ${row.end_time}${Boolean(Number(row.crosses_midnight)) ? " (+1 day)" : ""}` : "—");

export function ShiftsTable({ items, canManage }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter(isActive).length, inactive: items.filter((x) => !isActive(x)).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => isActive(x) === (tab === "active"))), [items, tab]);

  const columns = [
    { accessorKey: "code", header: "Code", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              <AlarmClock className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="truncate font-medium">{row.original.name}</span>
        </div>
      ),
    },
    { id: "times", header: "Times", cell: ({ row }) => <span className="tabular-nums">{timesOf(row.original)}</span> },
    { accessorKey: "kind", header: "Kind", cell: ({ getValue }) => SHIFT_KIND_LABELS[getValue()] ?? getValue() },
    { accessorKey: "is_night_shift", header: "Night", cell: ({ getValue }) => yesNo(getValue()) },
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
          <ShiftDepartmentsDialog shift={{ id: row.original.id, name: row.original.name }} canManage={canManage} />
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canManage ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`/settings/hrm/shifts/${row.original.id}/edit`}>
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
        searchPlaceholder="Search shifts..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No shifts yet — add one to get started." : `No ${tab} shifts.`}
      />
    </div>
  );
}
