import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { FitPageSize } from "@/components/common/fit-page-size";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { approvalService } from "@/features/approval/services/approvalService";
import { employeeService } from "@/features/employee/services/employeeService";
import { DueListFilters } from "../components/due-list-filters";
import { ProbationConfirmationsTable } from "../components/probation-confirmations-table";

export const metadata = { title: "Probation confirmation — Ahanex" };

// HRM -> Probation confirmation: open probations ending within the HR Policy review days (or already over), with "Send for approval".
export default async function ProbationConfirmationPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PROBATION.ACCESS"); // the menu itself
  const query = (await searchParams) ?? {};

  let result;
  let requests;
  let approvalRequired;
  let filterOptions;
  try {
    result = await employeeService.listProbationsDue(actor, query); // probation View right and data scope
    filterOptions = await employeeService.dueFilterOptions(actor, "HR.PROBATION.VIEW");
    const [open, required] = await Promise.all([
      approvalService.openRequestsFor(actor, "PROBATION_CONFIRMATION", result.items.map((row) => row.id)),
      approvalService.isRequired("PROBATION_CONFIRMATION"),
    ]);
    requests = Object.fromEntries(open);
    approvalRequired = required;
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const f = result.filters;
  const filtered = Boolean(f.q || f.organizationId || f.departmentId || f.due === "OVERDUE");
  const keep = { size: query.size ? result.pageSize : "", q: f.q, organizationId: f.organizationId ?? "", departmentId: f.departmentId ?? "", due: f.due === "ALL" ? "" : f.due };
  const canConfirm = holdsAnywhere(actor, "HR.PROBATION.EDIT"); // the service checks it again, in the employee's scope

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Probation confirmation</h1>
          <p className="text-sm text-muted-foreground">
            Probations ending within {result.reviewDays} days, or already over. A confirmation goes through the Probation confirmation workflow.
          </p>
        </div>
      </header>

      <DueListFilters key={JSON.stringify(f)} filters={f} organizations={filterOptions.organizations} departments={filterOptions.departments} size={query.size ? result.pageSize : ""} dueLabel="Overdue" />

      <ProbationConfirmationsTable items={result.items} requests={requests} canEdit={canConfirm} approvalRequired={approvalRequired} emptyMessage={filtered ? "No probation matches the search or filters." : undefined} />

      <FitPageSize tableId="renewals-table" current={result.pageSize} />
      <Pager basePath="/hr/probation-confirmation" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="probations" />
    </div>
  );
}
