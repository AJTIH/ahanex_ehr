import Link from "next/link";
import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Button } from "@/components/ui/button";
import { Pager } from "@/components/common/pager";
import { FitPageSize } from "@/components/common/fit-page-size";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { employeeService } from "@/features/employee/services/employeeService";
import { wageService } from "@/features/wage/services/wageService";
import { DueListFilters } from "@/features/employee/components/due-list-filters";
import { WagesTable } from "../components/wages-table";

export const metadata = { title: "Wages — Ahanex" };

const STATUSES = [
  { value: "ACTIVE", label: "Active" },
  { value: "LEFT", label: "Left" },
  { value: "ALL", label: "All" },
];

export default async function WagesPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.WAGE.ACCESS"); // the menu itself; the pay lines need the PAYROLL rights and the sensitive-data switch
  const query = (await searchParams) ?? {};
  let result;
  let filterOptions;
  try {
    // The View right and the data scope are checked in the service; the list holds no amount.
    result = await wageService.list(actor, { q: query.q, organizationId: query.organizationId, departmentId: query.departmentId, status: query.status, page: query.page, size: query.size });
    filterOptions = await employeeService.dueFilterOptions(actor, "HR.EMPLOYEE.VIEW");
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const f = result.filters;
  const filtered = Boolean(f.q || f.organizationId || f.departmentId);
  const size = query.size ? result.pageSize : "";
  const status = f.status;
  const keep = { size, q: f.q, organizationId: f.organizationId ?? "", departmentId: f.departmentId ?? "", status: status === "ACTIVE" ? "" : status };
  const statusHref = (value) => {
    const params = new URLSearchParams();
    for (const [key, v] of Object.entries({ ...keep, status: value === "ACTIVE" ? "" : value })) if (v) params.set(key, String(v));
    const text = params.toString();
    return text ? `/hr/wages?${text}` : "/hr/wages";
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Wages</h1>
          <p className="text-sm text-muted-foreground">
            The pay lines of each Emp No. Wage amounts are sensitive: they open only with the Payroll rights and the sensitive-data switch, and every view is recorded.
          </p>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <DueListFilters key={JSON.stringify(f)} filters={f} organizations={filterOptions.organizations} departments={filterOptions.departments} size={size} showDue={false} />
        <div className="flex items-center gap-1" role="group" aria-label="Employment status">
          {STATUSES.map(({ value, label }) => (
            <Button key={value} asChild size="sm" variant={status === value ? "default" : "outline"}>
              <Link href={statusHref(value)} aria-current={status === value ? "true" : undefined}>{label}</Link>
            </Button>
          ))}
        </div>
      </div>

      <WagesTable items={result.items} showCounts={result.showCounts} emptyMessage={filtered ? undefined : "No employees yet."} />

      <FitPageSize tableId="wages-table" current={result.pageSize} />
      <Pager basePath="/hr/wages" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="employees" />
    </div>
  );
}
