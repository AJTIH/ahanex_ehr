import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage, parsePageSize } from "@/lib/pagination";
import { FitPageSize } from "@/components/common/fit-page-size";
import { employeeService } from "@/features/employee/services/employeeService";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { STAGES } from "@/features/employment-category/constants/stages";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";
import { LeaveBalancesFilters } from "../components/leave-balances-filters";
import { LeaveBalancesTable } from "../components/leave-balances-table";

export const metadata = { title: "Leave balances — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);
// A filter id from the URL: a whole number >= 1, else not set (a bad value never errors the page).
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

// HRM -> Leave -> Balances: the employees in the caller's data scope with their balance per leave type (rows to a page fit the screen), filtered by
// organization, department and category, searched by Emp No or name. The rows per page fit the window height
// (FitPageSize puts ?size= in the URL; without it the service uses 25). The Leave menu opens it (HR.LEAVE.ACCESS); the service needs
// HR.LEAVE.VIEW and limits the list to the caller's scope.
export default async function LeaveBalancesPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVE.ACCESS"); // the menu itself
  const query = (await searchParams) ?? {};
  const filters = {
    q: String(first(query.q) ?? "").trim().slice(0, 60),
    organizationId: idOf(query.organizationId),
    departmentId: idOf(query.departmentId),
    categoryId: idOf(query.categoryId),
  };

  let result;
  let options;
  let categories;
  try {
    result = await leaveLedgerService.listBalances(actor, { ...filters, search: filters.q, page: parsePage(query.page), pageSize: query.size ? parsePageSize(query.size) : undefined });
    options = await employeeService.dueFilterOptions(actor, "HR.LEAVE.VIEW"); // organization and department names only
    categories = (await employmentCategoryService.listActiveByStages(actor, STAGES)).map((entry) => ({ id: Number(entry.id), name: entry.name }));
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const filtered = Boolean(filters.q || filters.organizationId || filters.departmentId || filters.categoryId);
  const size = query.size ? result.pageSize : "";
  const keep = { size, q: filters.q, organizationId: filters.organizationId, departmentId: filters.departmentId, categoryId: filters.categoryId };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave balances</h1>
          <p className="text-sm text-muted-foreground">
            The leave balance of each employee, one column for every leave type that appears on this page. Open an employee for the ledger behind the figures.
          </p>
        </div>
      </header>

      <LeaveBalancesFilters key={JSON.stringify(filters)} filters={filters} size={size} organizations={options.organizations} departments={options.departments} categories={categories} />

      <FitPageSize tableId="leave-balances-table" current={result.pageSize} />
      <LeaveBalancesTable
        items={result.items}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        params={keep}
        emptyMessage={filtered ? "No employee matches the search or filters." : "No employee to show."}
      />
    </div>
  );
}
