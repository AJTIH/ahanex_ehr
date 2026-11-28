"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { DataTable } from "@/components/common/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { verifyProfileAction } from "../actions/verification-actions";

const FILTERS = { PENDING: "Pending", VERIFIED: "Verified", ALL: "All" };

// rows: verificationService.list().rows. Level 1 is verified by HR staff, Level 2 by the HR Manager (each holds its own right).
// Sorting, search and paging run in the browser over the scope-limited list, like "Profiles to complete".
export function VerificationTable({ rows, days, canVerify1, canVerify2 }) {
  return (
    <Tabs defaultValue="1" className="flex flex-col gap-4">
      <TabsList>
        <TabsTrigger value="1">Level 1 · mandatory fields</TabsTrigger>
        <TabsTrigger value="2">Level 2 · full profile</TabsTrigger>
      </TabsList>
      <TabsContent value="1">
        <LevelList rows={rows} level={1} dueDays={days.level1} canVerify={canVerify1} fromDate={days.fromDate} />
      </TabsContent>
      <TabsContent value="2">
        <LevelList rows={rows} level={2} dueDays={days.level2} canVerify={canVerify2} fromDate={days.fromDate} />
      </TabsContent>
    </Tabs>
  );
}

function LevelList({ rows, level, dueDays, canVerify, fromDate }) {
  const router = useRouter();
  const [filter, setFilter] = useState("PENDING");
  const [pending, startTransition] = useTransition();
  const view = (row) => (level === 1 ? row.level1 : row.level2);
  const shown = rows.filter((row) => (filter === "ALL" ? true : filter === "VERIFIED" ? view(row).verified : !view(row).verified));

  function verify(row) {
    startTransition(async () => {
      try {
        await unwrapAction(verifyProfileAction({ employeeId: row.employeeId, level }));
        notifySaved({ entity: `Level ${level} verification`, name: row.name, isEdit: false });
        router.refresh();
      } catch (error) {
        notifyError("Couldn't verify", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  const columns = [
    { accessorKey: "employeeNo", header: "Emp No", cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span> },
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => (
        <Link href={`/hr/employees/${row.original.employeeId}/profile`} className="font-medium hover:underline">
          {row.original.name}
        </Link>
      ),
    },
    {
      id: "percent",
      header: "Completion",
      accessorFn: (row) => view(row).percent,
      cell: ({ row }) => {
        const v = view(row.original);
        return (
          <div className="flex min-w-44 flex-col gap-1">
            <div className="flex items-center gap-2">
              <Progress value={v.percent} aria-label={`${row.original.name} Level ${level} completion`} className="h-1.5 flex-1" />
              <span className="w-10 text-right text-sm tabular-nums">{v.percent}%</span>
            </div>
            {!v.verified && v.percent < 100 && (
              <span className="text-xs text-destructive" title={v.missing.join(", ")}>
                Profile not complete — please complete it.
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "due",
      header: "Due",
      meta: { hideBelow: "md" },
      accessorFn: (row) => view(row).due ?? "",
      cell: ({ row }) => {
        const v = view(row.original);
        return (
          <span className="flex items-center gap-1.5 text-sm whitespace-nowrap">
            {v.due ?? "—"}
            {v.overdue && (
              <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">
                Overdue
              </Badge>
            )}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => (view(row).verified ? "Verified" : "Pending"),
      cell: ({ row }) => {
        const v = view(row.original);
        if (v.verified) {
          return (
            <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2" title={v.verifiedBy ? `Verified by ${v.verifiedBy}` : undefined}>
              <BadgeCheck /> Verified
            </Badge>
          );
        }
        if (level === 2 && row.original.level2.waitingForLevel1) return <span className="text-xs text-muted-foreground">Waiting for Level 1</span>;
        return (
          <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
            Pending
          </Badge>
        );
      },
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => {
        const v = view(row.original);
        if (!canVerify || v.verified) return null;
        const blocked = (level === 2 && row.original.level2.waitingForLevel1) || v.percent < 100;
        return (
          <Button type="button" size="sm" disabled={blocked || pending} onClick={() => verify(row.original)} aria-label={`Verify Level ${level} for ${row.original.name}`}>
            Verify
          </Button>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {level === 1 ? "The mandatory fields must be complete." : "The full profile (Level 1 and Level 2 fields) must be complete, and Level 1 verified first."} Due {dueDays} days after joining{fromDate ? `, for staff who joined on or after ${fromDate}` : ""}.
      </p>
      <DataTable
        columns={columns}
        data={shown}
        pageSize={10}
        searchPlaceholder="Search name or Emp No…"
        emptyMessage={filter === "PENDING" ? "Nothing waiting for verification." : "No employees to show."}
        toolbar={
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger aria-label="Show" size="sm" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(FILTERS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </div>
  );
}
