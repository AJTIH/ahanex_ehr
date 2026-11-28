import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { TeamAttendanceToolbar } from "@/features/attendance/components/team-attendance-toolbar";
import { LeaveCalendarGrid } from "../components/leave-calendar-grid";
import { leaveCalendarService } from "../services/leaveCalendarService";

export const metadata = { title: "Leave calendar — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

// HRM -> Leave -> Leave calendar: one month of the departments a head heads (or, for HR, the departments HR may see), people down the side and the days across,
// showing who is on leave, who has leave waiting for approval, holidays and days off. It says only "On leave": never the kind of leave or the reason. A month up to
// a year back or ahead. The address holds the choice (organization, department, children, month, search, page); a bad value never errors the page.
export default async function LeaveCalendarPage({ searchParams }) {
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
      data = await leaveCalendarService.getCalendar(actor, ask, askMonth);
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

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave calendar</h1>
          <p className="text-sm text-muted-foreground">Who is on leave, day by day, in the departments you may see. It shows only that a person is on leave, not the kind of leave.</p>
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
      <LeaveCalendarGrid data={data} />
      <Pager basePath="/hr/leave/calendar" params={keep} page={data.page.page} pageSize={data.page.pageSize} total={data.page.total} noun="employees" />
    </div>
  );
}
