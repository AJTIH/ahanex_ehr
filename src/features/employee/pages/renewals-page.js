import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { FitPageSize } from "@/components/common/fit-page-size";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { approvalService } from "@/features/approval/services/approvalService";
import { employeeService } from "@/features/employee/services/employeeService";
import { campusToday } from "@/features/employee/rules/termRules";
import { DueListFilters } from "../components/due-list-filters";
import { RenewalsTable } from "../components/renewals-table";

export const metadata = { title: "Renewal / Confirmation — Ahanex" };

export default async function RenewalsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.RENEWAL.ACCESS"); // the menu itself
  const query = (await searchParams) ?? {};
  let result;
  let categories;
  let policy;
  let filterOptions;
  let approvalRequired = true;
  let requests = {};
  try {
    result = await employeeService.listRenewals(actor, query); // View right and data scope
    [approvalRequired, requests] = await Promise.all([
      approvalService.isRequired("CONTRACT_RENEWAL"),
      approvalService.openRequestsFor(actor, "CONTRACT_RENEWAL", result.items.map((row) => row.id)).then((open) => Object.fromEntries(open)),
    ]);
    categories = await employeeService.renewalCategories(actor);
    policy = await hrPolicyService.getPolicy(); // the automatic-renewal switch is a campus-wide setting
    filterOptions = await employeeService.dueFilterOptions(actor, "HR.RENEWAL.VIEW");
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canIssue = holdsAnywhere(actor, "HR.RENEWAL.EDIT");
  const today = campusToday(); // a scheduled row whose start date has passed is flagged
  const f = result.filters;
  const filtered = Boolean(f.q || f.organizationId || f.departmentId || f.stage || f.due === "OVERDUE");
  // What the pager carries from page to page: the size the screen measured and the search / filters.
  const keep = { size: query.size ? result.pageSize : "", q: f.q, organizationId: f.organizationId ?? "", departmentId: f.departmentId ?? "", stage: f.stage ?? "", due: f.due === "ALL" ? "" : f.due };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/settings/hrm" label="Back to HRM settings" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Renewal / Confirmation</h1>
          <p className="text-sm text-muted-foreground">
            Terms ending within {result.reviewDays} days, or already over. HR Policy: there is no automatic extension; a term continues only when a person approves the next one.
          </p>
        </div>
      </header>

      <DueListFilters key={JSON.stringify(f)} filters={f} organizations={filterOptions.organizations} departments={filterOptions.departments} size={query.size ? result.pageSize : ""} showStage />

      <RenewalsTable items={result.items} categories={categories} canIssue={canIssue} autoRenewEnabled={policy.autoRenewEnabled} today={today} approvalRequired={approvalRequired} requests={requests} emptyMessage={filtered ? "No term matches the search or filters." : undefined} />

      <FitPageSize tableId="renewals-table" current={result.pageSize} />
      <Pager basePath="/hr/renewals" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="terms" />
    </div>
  );
}
