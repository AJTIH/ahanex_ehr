import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { FitPageSize } from "@/components/common/fit-page-size";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { employeeService } from "@/features/employee/services/employeeService";
import { DueListFilters } from "../components/due-list-filters";
import { DesignationChangeTable } from "../components/designation-change-table";

export const metadata = { title: "Change designation — Ahanex" };

export default async function DesignationChangePage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EMPLOYEE.ACCESS"); // the menu itself; the button needs the Edit right
  const query = (await searchParams) ?? {};
  const canEdit = holdsAnywhere(actor, "HR.EMPLOYEE.EDIT"); // the service checks the right and the employee's scope again on every change
  let result;
  let filterOptions;
  let designations = [];
  try {
    // Only people who work here now; the View right and the data scope are checked in the service.
    result = await employeeService.list(actor, { q: query.q, organizationId: query.organizationId, departmentId: query.departmentId, page: query.page, size: query.size });
    filterOptions = await employeeService.dueFilterOptions(actor, "HR.EMPLOYEE.VIEW");
    if (canEdit) designations = await employeeService.designationChoices(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const f = result.filters;
  const filtered = Boolean(f.q || f.organizationId || f.departmentId);
  const size = query.size ? result.pageSize : "";
  const keep = { size, q: f.q, organizationId: f.organizationId ?? "", departmentId: f.departmentId ?? "" };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Change designation</h1>
          <p className="text-sm text-muted-foreground">
            Give an employee a new designation from a chosen day. The department and the Emp No stay; the old designation is kept in the history.
          </p>
        </div>
      </header>

      <DueListFilters key={JSON.stringify(f)} filters={f} organizations={filterOptions.organizations} departments={filterOptions.departments} size={size} showDue={false} />

      <DesignationChangeTable items={result.items} designations={designations} canEdit={canEdit} emptyMessage={filtered ? undefined : "No employees yet."} />

      <FitPageSize tableId="designation-change-table" current={result.pageSize} />
      <Pager basePath="/hr/designation-change" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="employees" />
    </div>
  );
}
