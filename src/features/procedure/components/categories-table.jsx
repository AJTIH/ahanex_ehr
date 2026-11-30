"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { deactivateCategoryAction } from "../actions/procedure-actions";
import { categoriesPath } from "../constants/procedure-constants";
import { DeactivateButton } from "./deactivate-button";
import { StatusBadge } from "./status-badge";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

// items: the categories (procedureService.listCategories). canEdit shows the edit and delete icons.
export function CategoriesTable({ items, canEdit }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter((x) => x.isActive).length, inactive: items.filter((x) => !x.isActive).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => x.isActive === (tab === "active"))), [items, tab]);

  const columns = [
    {
      accessorKey: "name",
      header: "Category",
      cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
    },
    { accessorKey: "groupName", header: "Group" },
    {
      accessorKey: "code",
      header: "Code",
      meta: { hideBelow: "sm" },
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span>,
    },
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ row }) => <StatusBadge active={row.original.isActive} />,
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end gap-1">
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`${categoriesPath}/${row.original.id}/edit`}>
              <PendingLinkIcon icon={Pencil} />
            </Link>
          </Button>
          {canEdit && row.original.isActive && <DeactivateButton id={row.original.id} name={row.original.name} entity="procedure category" action={deactivateCategoryAction} />}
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
        searchPlaceholder="Search procedure categories..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No procedure categories yet — add one to get started." : `No ${tab} procedure categories.`}
      />
    </div>
  );
}
