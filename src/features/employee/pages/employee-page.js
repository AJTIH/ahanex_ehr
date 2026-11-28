import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { FitPageSize } from "@/components/common/fit-page-size";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { employeeService } from "@/features/employee/services/employeeService";
import { userService } from "@/features/user/services/userService";
import { campusToday } from "@/features/employee/rules/termRules";
import { EmployeesTable } from "../components/employees-table";
import { EmployeeInfoDialog } from "../components/employee-info-dialog";

export const metadata = { title: "Employees — Ahanex" };

export default async function EmployeePage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EMPLOYEE.ACCESS"); // the menu itself
  const params = await searchParams;
  let result;
  let options;
  try {
    // View right and data scope are checked in the service; the list is paged and filtered in SQL.
    [result, options] = await Promise.all([employeeService.list(actor, params ?? {}), employeeService.formOptions(actor)]);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.EMPLOYEE.ADD");
  const canEdit = holdsAnywhere(actor, "HR.EMPLOYEE.EDIT");
  const canCreateLogin = holdsAnywhere(actor, "USER.ADD"); // the service checks the permission again
  const loginRoles = canCreateLogin ? await userService.loginRoleOptions(actor).catch((error) => { if (error?.code === "FORBIDDEN") return []; throw error; }) : []; // empty without ROLE.EDIT: the dialog then offers no role
  const canOpenProfile = holdsAnywhere(actor, "HR.PROFILE.ACCESS"); // the profile page checks the View right and the person's scope itself
  const keep = {
    q: result.filters.q,
    organizationId: result.filters.organizationId,
    departmentId: result.filters.departmentId,
    status: result.filters.status === "ACTIVE" ? "" : result.filters.status,
    stage: result.filters.stage ?? "",
  };

  const today = campusToday();
  const size = params?.size ? result.pageSize : ""; // set by the screen once it has measured its height; the filters and the pager carry it on

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/hr" label="Back to HRM" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Employees</h1>
            <p className="text-sm text-muted-foreground">The people other modules can name, for example as document custodians.</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <EmployeeInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/hr/employees/new">
                <Plus />
                <span className="max-sm:sr-only">Add employee</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <EmployeesTable
        items={result.items}
        sort={result.sort}
        filters={result.filters}
        organizations={options.organizations}
        departments={options.departments}
        size={size}
        filterKey={JSON.stringify(keep)}
        today={today}
        canOpenProfile={canOpenProfile}
        canEdit={canEdit}
        canCreateLogin={canCreateLogin}
        loginRoles={loginRoles}
        emptyMessage={
          result.total === 0 && !keep.q && !keep.organizationId && !keep.departmentId && !keep.status && !keep.stage
            ? "No employees yet — add one to get started."
            : "No employees match these filters."
        }
      />

      <Pager basePath="/hr/employees" params={{ ...keep, size, sort: result.sort?.key, dir: result.sort?.dir }} page={result.page} pageSize={result.pageSize} total={result.total} noun="employees" />
      <FitPageSize tableId="employee-table" current={result.pageSize} />
    </div>
  );
}
