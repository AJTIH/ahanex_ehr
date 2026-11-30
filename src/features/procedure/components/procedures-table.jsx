"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { deactivateProcedureAction } from "../actions/procedure-actions";
import { proceduresPath } from "../constants/procedure-constants";
import { DeactivateButton } from "./deactivate-button";
import { StatusBadge } from "./status-badge";

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

const amountCell = ({ getValue }) => <span className="tabular-nums">{formatRupees(getValue())}</span>;

// items: the procedures (procedureService.listProcedures). canEdit shows the edit and delete icons.
export function ProceduresTable({ items, canEdit }) {
  const [tab, setTab] = useState("all");
  const counts = useMemo(() => ({ all: items.length, active: items.filter((x) => x.isActive).length, inactive: items.filter((x) => !x.isActive).length }), [items]);
  const data = useMemo(() => (tab === "all" ? items : items.filter((x) => x.isActive === (tab === "active"))), [items, tab]);

  const columns = [
    {
      accessorKey: "name",
      header: "Procedure",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.original.name}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">{row.original.code}</span>
        </div>
      ),
    },
    { accessorKey: "groupName", header: "Group", meta: { hideBelow: "md" } },
    { accessorKey: "categoryName", header: "Category", meta: { hideBelow: "sm" } },
    { accessorKey: "rate", header: "Rate", cell: amountCell },
    { accessorKey: "minAmount", header: "Min", meta: { hideBelow: "md" }, cell: amountCell },
    { accessorKey: "maxAmount", header: "Max", meta: { hideBelow: "md" }, cell: amountCell },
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
            <Link href={`${proceduresPath}/${row.original.id}/edit`}>
              <PendingLinkIcon icon={Pencil} />
            </Link>
          </Button>
          {canEdit && row.original.isActive && <DeactivateButton id={row.original.id} name={row.original.name} entity="procedure" action={deactivateProcedureAction} />}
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
        searchPlaceholder="Search procedures..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No procedures yet — add one to get started." : `No ${tab} procedures.`}
      />
    </div>
  );
}
