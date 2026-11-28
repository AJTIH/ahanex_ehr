import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth/authorization";
import { hasAnyScope, resolveScope } from "@/lib/auth/scope";
import { ApplyForEmployee } from "../components/apply-for-employee";
import { LeaveApplicationsTable } from "../components/leave-applications-table";
import { leaveListInputFromQuery } from "../lib/leave-list-query";
import { leaveApplicationReadService } from "../services/leaveApplicationReadService";

export const metadata = { title: "Leave applications — Ahanex" };

const STATUSES = new Set(["PENDING", "APPROVED", "REJECTED", "RETURNED", "WITHDRAWN", "CANCELLED"]);
const int = (value) => {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

// HRM -> Leave -> Applications: the leave applications of the employees in the viewer's data scope (HR.LEAVE.VIEW), newest first, by year, with the follow-up
// filters (month, leave type, department, note, overdue only) and search by Emp No or name. An application that has waited longer than the policy's approval days
// at its step shows Overdue with a Remind button. A request is approved in the Approvals inbox (the application number links to it). HR with the cancel right can
// cancel an approved leave. Every filter is in the address; a bad value never errors the page (the plain list is shown).
export default async function LeaveApplicationsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVE.ACCESS");
  const input = leaveListInputFromQuery((await searchParams) ?? {});
  const resolve = (raw) => ({
    status: STATUSES.has(raw.status) ? raw.status : undefined,
    year: int(raw.year),
    allYears: raw.year === "all",
    month: int(raw.month),
    leaveTypeId: int(raw.leaveTypeId),
    departmentId: int(raw.departmentId),
    includeChildren: raw.includeChildren !== false,
    flag: raw.flag || undefined,
    overdue: raw.overdue === "1" || raw.overdue === "true",
    q: raw.q ?? "",
  });
  let selected = resolve(input);

  let data;
  try {
    data = await leaveApplicationReadService.listApplications(actor, { ...selected, page: input.page });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code !== "VALIDATION_ERROR" && error?.code !== "NOT_FOUND") throw error;
    selected = resolve({});
    data = await leaveApplicationReadService.listApplications(actor, {});
  }

  // The button is for anyone who holds the apply right somewhere (the server checks the employee's scope on every call).
  const canApplyForOthers = hasAnyScope(resolveScope(actor, "HR.LEAVE.APPLY"));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-1 flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave applications</h1>
          <p className="text-sm text-muted-foreground">The leave applications of the employees you may see. Open an application number to follow its approval; switch on Overdue only to chase the ones that have waited too long.</p>
        </div>
        {canApplyForOthers && <ApplyForEmployee />}
      </header>
      <LeaveApplicationsTable key={JSON.stringify(selected)} data={data} selected={selected} canCancelAny={hasPermission(actor, "HR.LEAVE.CANCEL")} />
    </div>
  );
}
