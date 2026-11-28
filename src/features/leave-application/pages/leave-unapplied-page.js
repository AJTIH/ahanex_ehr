import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { requireUser } from "@/lib/auth";
import { hasAnyScope, resolveScope } from "@/lib/auth/scope";
import { parsePage } from "@/lib/pagination";
import { TeamAttendanceToolbar } from "@/features/attendance/components/team-attendance-toolbar";
import { UnappliedLeaveList } from "../components/unapplied-leave-list";
import { leaveFollowUpService } from "../services/leaveFollowUpService";

export const metadata = { title: "Leave not applied — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

// HRM -> Leave -> Not applied: the days people of the departments a head heads (or, for HR, the departments HR may see) were absent with no leave applied for, and
// the applications still waiting for approval there. This month or last month. Who may open it is decided by the service (head records, or the scope of
// HR.LEAVE.VIEW): someone who is neither gets the 403 page; a department outside what the viewer may see is "not found" (the page says so and shows everything).
// The address holds the choice (organization, department, children, month, search, page), so the SERVER works out one bounded page; a bad value never errors the page.
export default async function LeaveUnappliedPage({ searchParams }) {
  const actor = await requireUser();
  const query = (await searchParams) ?? {};
  const raw = {
    organizationId: idOf(query.organization),
    departmentId: idOf(query.department),
    includeChildren: first(query.children) !== "0",
    q: String(first(query.q) ?? "").trim().slice(0, 60),
    page: parsePage(query.page),
  };
  const month = String(first(query.month) ?? "");

  // A bad month and a department that is not the viewer's can both be in the address: each is dropped in turn (at most twice), so the page always shows.
  let data;
  let problem = null;
  let ask = raw;
  let askMonth = month;
  for (let attempt = 0; !data; attempt += 1) {
    try {
      data = await leaveFollowUpService.getUnapplied(actor, ask, askMonth);
    } catch (error) {
      if (error?.code === "FORBIDDEN") forbidden();
      if (attempt >= 2) throw error;
      if (error?.code === "NOT_FOUND") {
        problem = "That department is not one you may see.";
        ask = { ...ask, organizationId: undefined, departmentId: undefined, page: 1 };
      } else if (error?.code === "VALIDATION_ERROR") {
        problem = error.message;
        askMonth = "";
      } else throw error;
    }
  }

  const keep = {
    organization: data.selected.organizationId ?? undefined,
    department: data.selected.departmentId ?? undefined,
    children: data.selected.includeChildren ? undefined : "0",
    month: data.month === data.current ? undefined : data.month,
    q: data.selected.q || undefined,
  };
  // HR may apply for the people it lists (the server checks the right and the employee's scope again); a head may not.
  const canApply = data.mode === "HR" && hasAnyScope(resolveScope(actor, "HR.LEAVE.APPLY"));
  // The Emp No opens that person's month: Team attendance for a head; for HR the Attendance report, which needs its own right (without it the Emp No is plain text).
  const openBase = data.mode === "HEAD" ? "/hr/team-attendance" : hasAnyScope(resolveScope(actor, "HR.ATTENDREPORT.VIEW")) ? "/hr/attendance-report" : null;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave not applied</h1>
          <p className="text-sm text-muted-foreground">
            The days people were absent with no leave applied for, and the applications still waiting for approval. Open an Emp No to see the person&apos;s month day by day.
          </p>
        </div>
      </header>

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}

      <TeamAttendanceToolbar
        key={JSON.stringify([data.selected, data.month])}
        organizations={data.organizations}
        departments={data.departments}
        selected={data.selected}
        month={data.month}
        current={data.current}
        previousMonth={data.previousMonth}
        nextMonth={data.nextMonth}
        canGoBack={data.canGoBack}
        canGoForward={data.canGoForward}
        minMonth={data.firstMonth}
        maxMonth={data.lastMonth}
      />
      <UnappliedLeaveList data={data} canApply={canApply} openBase={openBase} today={data.today} />
      <Pager basePath="/hr/leave/unapplied" params={{ ...keep, month: data.month === data.current ? undefined : data.month }} page={data.page.page} pageSize={data.page.pageSize} total={data.page.total} noun="employees" />
    </div>
  );
}
