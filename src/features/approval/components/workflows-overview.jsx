"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Ban, CheckCircle2, Download, Eye, FilePen, Pencil, Power, Printer, Workflow } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { setApprovalRequiredAction } from "../actions/workflow-actions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable } from "@/components/common/data-table";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { cn } from "cn";

const appliesTo = (w) => (w.scope === "ORGANIZATION" ? "Whole organization" : w.departments.map((d) => d.name).join(", "));
const draftOf = (w) => w.draftVersionNo ?? null;

const STATUS = {
  ACTIVE: { label: "Active", icon: CheckCircle2, tone: "text-chart-2" },
  INACTIVE: { label: "Inactive", icon: Ban, tone: "text-muted-foreground" },
};
const FILTERS = [{ value: "ALL", label: "All" }, ...Object.entries(STATUS).map(([value, { label }]) => ({ value, label }))];
const statusOf = (w) => (w.isActive ? "ACTIVE" : "INACTIVE");

const versionCell = (no, fallback) => (no ? <span className="text-sm tabular-nums">Version {no}</span> : <span className="text-sm text-muted-foreground">{fallback}</span>);

export function WorkflowSummary({ items }) {
  const active = items.filter((w) => w.isActive).length;
  const inactive = items.length - active;
  return (
    <SummaryTiles
      tiles={[
        { label: "Total workflows", value: items.length, icon: Workflow, tone: "text-chart-1 bg-chart-1/10" },
        { label: "Active", value: active, icon: CheckCircle2, tone: "text-chart-2 bg-chart-2/10" },
        { label: "Inactive", value: inactive, icon: Ban, tone: inactive ? "text-chart-3 bg-chart-3/10" : "text-muted-foreground bg-muted" },
        { label: "With a draft", value: items.filter((w) => draftOf(w)).length, icon: FilePen, tone: "text-chart-4 bg-chart-4/10" },
      ]}
    />
  );
}

// The "Approval required" switch of the kinds that have one (now: Probation confirmation). ON = the document needs a workflow (none created =
// it is refused with a message); OFF = it is approved / done directly. Other kinds are listed as always needing their workflow.
export function ApprovalSettingCard({ switches, canEdit }) {
  const [state, setState] = useState(() => Object.fromEntries(switches.map((k) => [k.code, k.required])));
  const [pending, startTransition] = useTransition();

  function change(kind, required) {
    const before = state[kind.code];
    setState((current) => ({ ...current, [kind.code]: required })); // shown at once; put back if the server refuses
    startTransition(async () => {
      try {
        await unwrapAction(setApprovalRequiredAction(kind.code, required));
        toast.success(required ? `Approval is required for ${kind.label}.` : `${kind.label} is now confirmed directly, without approval.`);
      } catch (error) {
        setState((current) => ({ ...current, [kind.code]: before }));
        notifyError("Couldn't change the setting", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Approval required</CardTitle>
        <CardDescription>
          When it is on, the document goes through its workflow; if no workflow has been created, it cannot be sent and a message says so. When it is off, the
          action is done directly, with no approval. Requests already waiting keep going through their approval.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {switches.map((k) => (
          <div key={k.code} className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
            <b>{k.label}</b>
            {k.switchable ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <Power aria-hidden="true" className={cn("size-4 shrink-0", state[k.code] ? "text-chart-2" : "text-muted-foreground")} />
                  {state[k.code] ? "Approval required" : "No approval — confirmed directly"}
                </span>
                <Switch
                  className="ml-auto"
                  aria-label={`Approval required for ${k.label}`}
                  checked={state[k.code]}
                  disabled={!canEdit || pending}
                  onCheckedChange={(checked) => change(k, checked)}
                />
              </>
            ) : (
              <span className="ml-auto text-xs text-muted-foreground">Always uses its workflow when one exists</span>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

// The workflow list: filter by status, search, sortable columns, a Manage/View link.
export function WorkflowsTable({ items, kinds, canEdit }) {
  const [filter, setFilter] = useState("ALL");
  const kindLabel = (code) => kinds.find((k) => k.code === code)?.label ?? code;

  const columns = [
    {
      id: "workflow",
      header: "Workflow",
      accessorFn: (w) => `${w.code} ${w.name}`,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.original.name}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">{row.original.code}</span>
        </div>
      ),
    },
    { id: "document", header: "Document", accessorFn: (w) => kindLabel(w.documentType), cell: ({ getValue }) => <span className="text-sm">{getValue()}</span> },
    { id: "organization", header: "Organization", accessorFn: (w) => w.organizationName, cell: ({ getValue }) => <span className="text-sm">{getValue()}</span> },
    { id: "appliesTo", header: "Applies to", accessorFn: appliesTo, cell: ({ getValue }) => <span className={cn("line-clamp-2 text-sm", getValue() === "Whole organization" && "text-muted-foreground")}>{getValue()}</span> },
    { id: "published", header: "In force", accessorFn: (w) => w.publishedVersionNo ?? 0, cell: ({ row }) => versionCell(row.original.publishedVersionNo, "None yet") },
    { id: "draft", header: "Draft", accessorFn: (w) => draftOf(w) ?? 0, cell: ({ row }) => versionCell(draftOf(row.original), "None") },
    {
      id: "status",
      header: "Status",
      accessorFn: statusOf,
      cell: ({ getValue }) => {
        const { label, icon: Icon, tone } = STATUS[getValue()];
        return (
          <span className="inline-flex items-center gap-1.5 text-sm">
            <Icon aria-hidden="true" className={cn("size-4", tone)} />
            {label}
          </span>
        );
      },
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex justify-end print:hidden">
          <Button asChild variant="ghost" size="sm">
            <Link href={`/approval-workflows/${row.original.id}`} aria-label={`${canEdit ? "Manage" : "View"} ${row.original.name}`}>
              <PendingLinkIcon icon={canEdit ? Pencil : Eye} />
              {canEdit ? "Manage" : "View"}
            </Link>
          </Button>
        </div>
      ),
    },
  ];

  const counts = useMemo(() => {
    const result = { ALL: items.length, ACTIVE: 0, INACTIVE: 0 };
    for (const w of items) result[statusOf(w)] += 1;
    return result;
  }, [items]);
  const data = useMemo(() => (filter === "ALL" ? items : items.filter((w) => statusOf(w) === filter)), [items, filter]);

  const toolbar = (
    <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1">
      {FILTERS.map(({ value, label }) => (
        <Button key={value} type="button" size="sm" variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {label}
          <span className="text-xs tabular-nums opacity-70">{counts[value]}</span>
        </Button>
      ))}
    </div>
  );

  return (
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search by code, name or document..."
      pageSize={10}
      toolbar={toolbar}
      emptyMessage={filter === "ALL" ? "No workflows yet." : `No ${STATUS[filter].label.toLowerCase()} workflows. Choose “All” to see every one.`}
    />
  );
}

function csvCell(v) {
  const t = String(v ?? "");
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

// Export CSV and Print, shown in the page header beside "Add workflow".
export function WorkflowsHeaderActions({ items, kinds }) {
  const kindLabel = (code) => kinds.find((k) => k.code === code)?.label ?? code;
  function exportCsv() {
    const head = ["Workflow", "Code", "Document", "Organization", "Applies to", "In force", "Draft", "Status"];
    const rows = items.map((w) => [w.name, w.code, kindLabel(w.documentType), w.organizationName, appliesTo(w), w.publishedVersionNo ? `Version ${w.publishedVersionNo}` : "None yet", draftOf(w) ? `Version ${draftOf(w)}` : "None", w.isActive ? "Active" : "Inactive"]);
    const blob = new Blob([[head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "approval-workflows.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="flex items-center gap-2 print:hidden">
      <Button type="button" variant="outline" size="sm" onClick={exportCsv}>
        <Download />
        Export CSV
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
        <Printer />
        Print
      </Button>
    </div>
  );
}
