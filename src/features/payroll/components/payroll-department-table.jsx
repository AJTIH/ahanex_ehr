"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, Search, X } from "lucide-react";
import { Pager } from "@/components/common/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/wage/components/format-rupees";
import { addressOf, pageForAddress } from "../rules/payroll-address";
import { StartAllDialog } from "./start-all-dialog";
import { StartRunDialog } from "./start-run-dialog";

const ALL = "all";
const INDENT = ["", "pl-4", "pl-8", "pl-12", "pl-16"]; // one step per level of depth, as far as the table is wide enough to show

// The list's statuses (payrollReviewService.listDepartments). "Open" is the month's own word for it on the department's page; on the list it is "Not started" so
// that it is never mistaken for the row's Open action.
const STATUS = {
  OPEN: { label: "Not started", variant: "outline" },
  BLOCKED: { label: "Blocked", variant: "destructive" },
  RUNNING: { label: "Running", variant: "default" },
  READY: { label: "Ready", variant: "secondary" },
  FINALISED: { label: "Finalised", variant: "secondary" },
};

// What a row shows. A Locked month whose job FAILED comes back as RUNNING with jobState FAILED: it is labelled from jobState. A department that pays nobody in the
// month is greyed ("Nobody to pay") and cannot be started.
function stateOf(row) {
  if (row.status === "RUNNING" && row.jobState === "FAILED") return { label: "Failed", variant: "destructive" };
  if (row.status === "OPEN" && row.employees === 0) return { label: "Nobody to pay", variant: "outline", idle: true };
  return STATUS[row.status] ?? { label: row.status, variant: "outline" };
}

// Search and status of the list. Applying puts them in the URL (dq, dstatus; the list goes back to its first page), so the SERVER reads the page again; nothing is
// filtered in the browser. The parent gives this component a key made of the applied filters, so a new address (Reset, the back button) shows its own values.
function DepartmentFilters({ filters, onApply }) {
  const [q, setQ] = useState(filters.q ?? "");
  const [status, setStatus] = useState(filters.status || ALL);
  const active = Boolean(filters.q || filters.status);

  // `next` holds the value that just changed (state has not updated yet when a select calls this).
  function apply(next = {}) {
    const v = { q, status, ...next };
    onApply({ q: v.q.trim(), status: v.status === ALL ? "" : v.status });
  }

  function reset() {
    setQ("");
    setStatus(ALL);
    onApply({ q: "", status: "" });
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Search and filter the departments">
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <Input aria-label="Search departments" type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Department name" maxLength={100} className="h-8 w-52" />
        <Button type="submit" variant="outline" size="icon-sm" aria-label="Search" title="Search">
          <Search />
        </Button>
      </form>

      <Select
        value={status}
        onValueChange={(value) => {
          setStatus(value);
          apply({ status: value });
        }}
      >
        <SelectTrigger aria-label="Status" size="sm" className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All statuses</SelectItem>
          {Object.entries(STATUS).map(([value, shown]) => (
            <SelectItem key={value} value={value}>{shown.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {active && (
        <Button type="button" variant="ghost" size="sm" onClick={reset}>
          <X />
          Reset
        </Button>
      )}
    </div>
  );
}

// The department list of one organization and month (payrollReviewService.listDepartments), in two parts.
//   The TOOLBAR, always visible: "Start all clean departments" and the "Include child departments" switch (which only means something once a department is chosen;
//   disabled with a hint until then), and the "Start all" result dialog.
//   The LIST: search, status filter, a row per department with its status, the people it pays and, for a user who may see amounts, the run's net total; "Start run"
//   for a department that can be started (the existing start dialog, for that department alone), the count of what blocks a blocked one with a link to its pre-check,
//   and "Open" (the existing screen with the department in the address); the pager. With `collapsed` (a department is chosen and its run is on the page) the list sits
//   behind a "Departments of {organization}" button, closed; the toolbar never does.
// `result` is { rows, total, page, pageSize }; a row carries `net` only for a user allowed to see amounts (the page reads the list without amounts once a department is
// chosen): with no row carrying it the column is not there, and a row without it shows nothing. `departments` ([{ id, name }]) names the departments of the "Start all"
// result, which carries ids only. `filters` is { q, status } as the page resolved them; `reviewPage` is the review table's own page (address key `page`), kept in every
// address of this list. The list's own keys are dq, dstatus and dpage.
export function PayrollDepartmentTable({ result, departments = [], organizationId, organizationName, departmentId = null, month, monthText, filters, reviewPage = 1, canRun = true, collapsed = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const rows = result.rows ?? [];
  const showNet = rows.some((row) => row.net !== undefined && row.net !== null);
  const columns = showNet ? 5 : 4;
  const [includeChildren, setIncludeChildren] = useState(false);

  const names = new Map(departments.map((d) => [Number(d.id), d.name]));
  for (const row of rows) names.set(Number(row.departmentId), row.name);
  const chosenName = departmentId == null ? null : (names.get(Number(departmentId)) ?? "this department");

  // Open: the department goes into the address; the list stays as it is (search, status, page), the review table's page belongs to the other department and is dropped.
  const openHref = (id) => addressOf(pathname, { organizationId, departmentId: id, month, dq: filters.q, dstatus: filters.status, dpage: pageForAddress(result.page) });
  // A new search or status: the list goes back to its first page, everything else stays.
  const apply = ({ q, status }) => router.push(addressOf(pathname, { organizationId, departmentId, month, page: pageForAddress(reviewPage), dq: q, dstatus: status }));

  const list = (
    <div className="flex flex-col gap-3">
      <DepartmentFilters key={`${filters.q}|${filters.status}`} filters={filters} onApply={apply} />

      <div className="rounded-lg border">
        <Table id="payroll-department-table" aria-label="Department list" className="min-w-[36rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Department</TableHead>
              <TableHead><span className="block text-right">Employees</span></TableHead>
              <TableHead>Status</TableHead>
              {showNet && <TableHead><span className="block text-right">Net pay</span></TableHead>}
              <TableHead><span className="block text-right">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns} className="h-16 text-center text-muted-foreground">No department matches.</TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const state = stateOf(row);
                const href = openHref(row.departmentId);
                const startable = row.status === "OPEN" && row.employees > 0 && row.blockerCount === 0;
                const progress = row.progress ?? { done: 0, total: 0 };
                const running = row.status === "RUNNING" && state.label === "Running";
                const negative = String(row.net ?? "").startsWith("-");
                return (
                  <TableRow key={row.departmentId} data-state={departmentId != null && Number(row.departmentId) === Number(departmentId) ? "selected" : undefined} className={state.idle ? "text-muted-foreground" : undefined}>
                    <TableCell>
                      <span className={`block font-medium ${INDENT[Math.min(row.depth ?? 0, INDENT.length - 1)]}`}>{row.isActive === false ? `${row.name} (inactive)` : row.name}</span>
                    </TableCell>
                    <TableCell><span className="block text-right tabular-nums">{row.employees}</span></TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Badge variant={state.variant}>{state.label}</Badge>
                        {row.status === "BLOCKED" && (
                          <Link href={href} aria-label={`${row.blockerCount} to clear for ${row.name}: open the pre-check`} className="text-xs text-destructive underline-offset-4 hover:underline">
                            {row.blockerCount} to clear
                          </Link>
                        )}
                        {running && progress.total > 0 && <span className="text-xs tabular-nums text-muted-foreground">{progress.done} of {progress.total}</span>}
                        {running && progress.total === 0 && row.jobState === "QUEUED" && <span className="text-xs text-muted-foreground">Waiting to start</span>}
                      </div>
                    </TableCell>
                    {showNet && (
                      <TableCell>
                        <span className={`block text-right tabular-nums ${negative ? "text-destructive" : ""}`}>{row.net !== undefined && row.net !== null ? formatRupees(row.net) : null}</span>
                      </TableCell>
                    )}
                    <TableCell>
                      <div className="flex items-center justify-end gap-2">
                        {startable && <StartRunDialog departmentId={row.departmentId} departmentName={row.name} month={month} monthText={monthText} disabled={!canRun} />}
                        <Button asChild variant="outline">
                          <Link href={href} aria-label={`Open ${row.name}`}>Open</Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Pager
        basePath={pathname}
        params={{ organizationId, departmentId, month, page: pageForAddress(reviewPage), dq: filters.q, dstatus: filters.status }}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        noun="departments"
        pageKey="dpage"
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Field orientation="horizontal" className="w-auto items-center gap-2">
          <Switch id="payroll-include-children" checked={Boolean(departmentId) && includeChildren} onCheckedChange={setIncludeChildren} disabled={!departmentId} />
          <FieldLabel htmlFor="payroll-include-children" className="text-sm font-normal">Include child departments</FieldLabel>
        </Field>
        <StartAllDialog
          organizationId={organizationId}
          organizationName={organizationName}
          departmentId={departmentId}
          departmentName={chosenName}
          includeChildren={includeChildren}
          month={month}
          monthText={monthText}
          names={names}
          hrefOf={openHref}
          disabled={!canRun}
        />
      </div>
      {!departmentId && (
        <p className="text-xs text-muted-foreground">
          Choose a department to start it with the departments below it. Until then, Start all covers every department of {organizationName} that you may run.
        </p>
      )}
      {!canRun && <p className="text-xs text-muted-foreground">Starting a run needs the Payroll run right.</p>}

      {collapsed ? (
        <Collapsible key={departmentId} className="flex flex-col gap-3">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="self-start">
              <ChevronDown /> Departments of {organizationName}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>{list}</CollapsibleContent>
        </Collapsible>
      ) : (
        list
      )}
    </div>
  );
}
