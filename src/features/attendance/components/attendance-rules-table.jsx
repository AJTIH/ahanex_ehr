"use client";

import Link from "next/link";
import { Pencil, TimerReset } from "lucide-react";
import { MISSED_TREATMENT_LABEL, PENALTY_LABEL } from "@/features/attendance/constants/attendance-rule-constants";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { RuleExamplesDialog } from "./rule-examples";

// The rule sets: the default first, then one per organization. Examples opens the worked examples of a row; Edit needs the Edit right (View without it).
export function AttendanceRulesTable({ items, canManage }) {
  const columns = [
    { accessorKey: "code", header: "Code", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              <TimerReset className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="truncate font-medium">{row.original.name}</span>
        </div>
      ),
    },
    { id: "organization", header: "Applies to", cell: ({ row }) => row.original.organizationName ?? "All organizations" },
    { id: "grace", header: "Grace (day / month)", cell: ({ row }) => <span className="tabular-nums">{row.original.lateGraceDayMinutes} / {row.original.lateGraceMonthMinutes} min</span> },
    { id: "late", header: "A late costs", cell: ({ row }) => PENALTY_LABEL[row.original.latePenalty] },
    { id: "early", header: "An early going costs", cell: ({ row }) => `${PENALTY_LABEL[row.original.earlyPenalty]}${row.original.earlyToleranceMinutes > 0 ? ` (after ${row.original.earlyToleranceMinutes} min)` : ""}` },
    { id: "missed", header: "A missed punch", cell: ({ row }) => MISSED_TREATMENT_LABEL[row.original.missedPunchTreatment] },
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ row }) =>
        row.original.isActive ? (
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
          <RuleExamplesDialog rule={row.original} />
          <Button asChild variant="ghost" size="icon-sm" aria-label={`${canManage ? "Edit" : "View"} ${row.original.name}`}>
            <Link href={`/settings/hrm/attendance-rules/${row.original.id}/edit`}>
              <PendingLinkIcon icon={Pencil} />
            </Link>
          </Button>
        </div>
      ),
    },
  ];

  return <DataTable columns={columns} data={items} searchPlaceholder="Search rules..." pageSize={10} emptyMessage="No attendance rules yet." />;
}
