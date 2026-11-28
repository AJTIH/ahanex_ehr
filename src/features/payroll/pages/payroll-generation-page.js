import Link from "next/link";
import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { monthLabel } from "@/features/payroll/rules/month";
import { addressOf, pageForAddress } from "@/features/payroll/rules/payroll-address";
import { payrollReviewService } from "@/features/payroll/services/payrollReviewService";
import { DEPARTMENT_LIST_STATUSES } from "@/features/payroll/validations/payroll-validation";
import { CancelRunDialog } from "../components/cancel-run-dialog";
import { PayrollDepartmentTable } from "../components/payroll-department-table";
import { PayrollMonthPicker } from "../components/payroll-month-picker";
import { PayrollPrecheckPanel } from "../components/payroll-precheck-panel";
import { FinaliseRunButton, PayrollReviewTable } from "../components/payroll-review-table";
import { PayrollRunStatus } from "../components/payroll-run-status";
import { PayrollSummaryStrip } from "../components/payroll-summary-strip";

export const metadata = { title: "Payroll generation — Ahanex" };

const PAGE_SIZE = 50;
const LIST_PAGE_SIZE = 25; // the department list
const MAX_PAGE = 10_000; // the services clamp a page to this too; a larger number in the address (1e30) must not reach a schema that rejects it
const PATH = "/hr/payroll";
const PERIOD_STATUS = {
  OPEN: { label: "Open", variant: "outline" },
  LOCKED: { label: "Locked", variant: "default" },
  FINALISED: { label: "Finalised", variant: "secondary" },
};

function StatusBadge({ status }) {
  const shown = PERIOD_STATUS[status] ?? { label: status, variant: "outline" };
  return <Badge variant={shown.variant}>{shown.label}</Badge>;
}

const pageOf = (value) => {
  const page = Math.trunc(Number(value));
  return Number.isFinite(page) && page > 0 ? Math.min(page, MAX_PAGE) : 1;
};

// The actor as a user WITHOUT the sensitive-data switch: less access, never more. payrollReviewService.listDepartments adds the run totals (`net`) to its rows,
// and writes one audited SENSITIVE_READ for them, only when the actor has the switch. Used for the department list whenever a department is chosen: the list is
// then collapsed behind a button and nobody opens an amount from it, so no amount is read and no audit row is written for nothing (also not on each 5-second
// refresh while the chosen run calculates). The service API is unchanged.
const withoutAmounts = (actor) => ({ ...actor, sensitiveAccess: false });

const first = (value) => (Array.isArray(value) ? value[0] : value);

// Another month of the department: the department list keeps its search and status (not its page).
const hrefOf = (organizationId, departmentId, month, list) => addressOf(PATH, { organizationId, departmentId, month, dq: list.q, dstatus: list.status });

function Header() {
  return (
    <header className="flex items-start gap-2">
      <BackButton href="/hr" label="Back to HRM" />
      <div className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Payroll generation</h1>
        <p className="text-sm text-muted-foreground">
          Pick an organization, a department and a month that has ended, clear the pre-check, then start the run. The department&apos;s month is locked while the run is reviewed;
          other departments are not affected. Amounts open only with the Payroll view right and the sensitive-data switch, and every view is recorded.
        </p>
      </div>
    </header>
  );
}

export default async function PayrollGenerationPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PAYROLL.ACCESS"); // the menu itself; amounts need PAYROLL.VIEW and the sensitive-data switch (service)
  const query = (await searchParams) ?? {};

  let options;
  try {
    options = await payrollReviewService.screenOptions(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  if (options.organizations.length === 0 || options.months.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        <Header />
        <Card>
          <CardHeader>
            <CardTitle>No department to run</CardTitle>
            <CardDescription>Your Payroll access does not cover any active department of this campus.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  // The address holds organizationId, departmentId and month. The organization is the one in the address, else the chosen department's, else the first;
  // the department only counts when it belongs to that organization (a department of another organization is ignored: nothing is read for it).
  const requested = options.departments.find((d) => String(d.id) === String(query.departmentId ?? "")) ?? null;
  const organization =
    options.organizations.find((o) => String(o.id) === String(query.organizationId ?? "")) ??
    (requested ? options.organizations.find((o) => o.id === Number(requested.organizationId)) : null) ??
    options.organizations[0];
  const department = requested && Number(requested.organizationId) === organization.id ? requested : null;
  const month = options.months.includes(query.month) ? query.month : options.months[0];
  const monthText = monthLabel(month);
  const months = options.months.map((value) => ({ value, label: monthLabel(value) }));

  // The department list has address keys of its own (dq, dstatus, dpage): the review table below already uses `page`. A bad value is simply ignored.
  const listStatus = String(first(query.dstatus) ?? "");
  const listFilters = { q: String(first(query.dq) ?? "").trim().slice(0, 100), status: DEPARTMENT_LIST_STATUSES.includes(listStatus) ? listStatus : "", page: pageOf(first(query.dpage)) };
  const list = { dq: listFilters.q, dstatus: listFilters.status, dpage: pageForAddress(listFilters.page) };
  const mayRun = holdsAnywhere(actor, "PAYROLL.RUN"); // only what to offer: the service checks the right and the scope again at every start

  async function readDepartments(reader = actor) {
    try {
      return await payrollReviewService.listDepartments(reader, { organizationId: organization.id, month, q: listFilters.q, status: listFilters.status, page: listFilters.page, pageSize: LIST_PAGE_SIZE });
    } catch (error) {
      if (error?.code === "FORBIDDEN") forbidden();
      throw error;
    }
  }
  const departmentTable = (result, reviewPage) => (
    <PayrollDepartmentTable
      result={result}
      departments={options.departments.filter((d) => Number(d.organizationId) === organization.id)}
      organizationId={organization.id}
      organizationName={organization.name}
      departmentId={department ? department.id : null}
      month={month}
      monthText={monthText}
      filters={{ q: listFilters.q, status: listFilters.status }}
      reviewPage={reviewPage}
      canRun={mayRun}
      collapsed={Boolean(department)}
    />
  );

  // No department chosen: the pickers, the request to choose one, and the department list of the organization. No run is read or shown.
  if (!department) {
    const found = await readDepartments();
    return (
      <div className="flex flex-col gap-5">
        <Header />
        <PayrollMonthPicker organizations={options.organizations} departments={options.departments} months={months} organizationId={organization.id} departmentId={null} month={month} list={list} />
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">Choose a department</p>
        <section aria-label="Departments" className="flex flex-col gap-3">
          <h2 className="font-heading text-base font-semibold">Departments of {organization.name}, {monthText}</h2>
          {departmentTable(found, 1)}
        </section>
      </div>
    );
  }

  let state;
  let lines = null;
  const reviewPage = pageOf(query.page);
  try {
    state = await payrollReviewService.getState(actor, { departmentId: department.id, month });
    // The lines (amounts, one audited read each) only once the job has finished: never on every 5-second refresh while it calculates.
    const working = state.jobState === "QUEUED" || state.jobState === "RUNNING" || state.cancelRequested;
    if (state.status !== "OPEN" && !working && state.jobState !== "FAILED") {
      lines = await payrollReviewService.listLines(actor, { departmentId: department.id, month, page: reviewPage, pageSize: PAGE_SIZE });
    }
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  // With a department chosen the department list sits above the run, collapsed, and its toolbar (Start all, the child-departments switch) is always shown. The list is
  // read WITHOUT amounts (withoutAmounts): no net column and no audited amount read for a table that stays closed, nor on each 5-second refresh while the run calculates.
  // The list stays mounted whatever the run does, so an open "Start all" result is not lost when the chosen department starts working.
  const listing = await readDepartments(withoutAmounts(actor));

  return (
    <div className="flex flex-col gap-5">
      <Header />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <PayrollMonthPicker
          organizations={options.organizations}
          departments={options.departments}
          months={months}
          organizationId={organization.id}
          departmentId={department.id}
          month={month}
          list={list}
        />
        <p className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{department.name}, {monthText}:</span>
          <StatusBadge status={state.status} />
        </p>
      </div>

      {departmentTable(listing, reviewPage)}

      {state.status === "OPEN" && (
        <PayrollPrecheckPanel
          precheck={state.precheck}
          canRun={state.canRun}
          runnable={state.runnable}
          departmentId={department.id}
          departmentName={department.name}
          month={month}
          monthText={monthText}
        />
      )}

      {state.status === "LOCKED" && (
        <>
          <PayrollRunStatus jobState={state.jobState} progress={state.progress} jobError={state.jobError} cancelRequested={state.cancelRequested} />
          <div className="flex flex-wrap items-center gap-2">
            <CancelRunDialog departmentId={department.id} month={month} monthText={monthText} disabled={!state.canCancel} />
            <FinaliseRunButton enabled={state.finaliseEnabled} departmentId={department.id} month={month} />
          </div>
        </>
      )}

      {state.status === "FINALISED" && (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">This payroll run is finalised. It cannot change.</p>
      )}

      {lines && (
        <section aria-label="Calculated lines" className="flex flex-col gap-3">
          {!lines.restricted && <PayrollSummaryStrip summary={lines.summary} />}
          <PayrollReviewTable result={lines} />
          {!lines.restricted && (
            <Pager basePath={PATH} params={{ organizationId: organization.id, departmentId: department.id, month, dq: list.dq, dstatus: list.dstatus, dpage: list.dpage }} page={lines.page} pageSize={lines.pageSize} total={lines.total} noun="employees" />
          )}
        </section>
      )}

      <section aria-label="Past runs" className="flex flex-col gap-2">
        <h2 className="font-heading text-base font-semibold">Past runs of {department.name}</h2>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Department</TableHead>
                <TableHead>Month</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.runs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="h-16 text-center text-muted-foreground">No payroll run yet.</TableCell>
                </TableRow>
              ) : (
                state.runs.map((run) => (
                  <TableRow key={run.month}>
                    <TableCell>{department.name}</TableCell>
                    <TableCell>
                      {options.months.includes(run.month) ? (
                        <Link href={hrefOf(organization.id, department.id, run.month, listFilters)} className="font-medium underline-offset-4 hover:underline">{monthLabel(run.month)}</Link>
                      ) : (
                        <span className="font-medium">{monthLabel(run.month)}</span>
                      )}
                    </TableCell>
                    <TableCell><StatusBadge status={run.status} /></TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
