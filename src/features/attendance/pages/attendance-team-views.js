import { forbidden, notFound } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { parsePage } from "@/lib/pagination";
import { TeamAttendanceToolbar } from "@/features/attendance/components/team-attendance-toolbar";
import { TeamAttendanceTable } from "@/features/attendance/components/team-attendance-table";
import { AttendanceSheetActions } from "@/features/attendance/components/attendance-sheet-actions";
import { MyAttendanceToolbar } from "@/features/attendance/components/my-attendance-toolbar";
import { MyAttendanceSummary } from "@/features/attendance/components/my-attendance-summary";
import { MyAttendanceDays } from "@/features/attendance/components/my-attendance-days";

// The two views that Team attendance (heads of department) and the Attendance report (HR) share: the team list for a month, and one person's month on the
// sheet. A page passes its `config`:
//   { basePath, title, description, withOrganizations, notFoundMessage, getTeam(actor, query, month), getEmployee(actor, employmentId, month) }
// Who may open the page is decided by the SERVICE the page passes in (head records, or the scoped right); here a refusal only becomes the 403 / 404 page.
// The URL holds the choice (organization, department, children, month, q, page) so the SERVER works out one bounded page; a bad value never errors the page.
const first = (value) => (Array.isArray(value) ? value[0] : value);
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

function Notice({ children }) {
  return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

export async function TeamListView({ actor, query, config }) {
  const raw = {
    organizationId: config.withOrganizations ? idOf(query.organization) : undefined,
    departmentId: idOf(query.department),
    includeChildren: first(query.children) !== "0",
    q: String(first(query.q) ?? "").trim().slice(0, 60),
    page: parsePage(query.page),
  };
  const month = String(first(query.month) ?? "");

  let data;
  let problem = null;
  try {
    data = await config.getTeam(actor, raw, month);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "NOT_FOUND") {
      problem = config.notFoundMessage;
      data = await config.getTeam(actor, { ...raw, organizationId: undefined, departmentId: undefined, page: 1 }, month);
    } else if (error?.code === "VALIDATION_ERROR") {
      problem = error.message;
      data = await config.getTeam(actor, raw, "");
    } else throw error;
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
          <h1 className="font-heading text-2xl font-bold tracking-tight">{config.title}</h1>
          <p className="text-sm text-muted-foreground">{config.description}</p>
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
      />
      {config.withSheetSwitch && (
        <AttendanceSheetActions
          basePath={config.basePath}
          query={new URLSearchParams(Object.entries(keep).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString()}
          view="summary"
        />
      )}
      <TeamAttendanceTable basePath={config.basePath} people={data.people} openParams={{ ...keep, page: data.page.page > 1 ? data.page.page : undefined, month: data.month }} />
      <Pager basePath={config.basePath} params={keep} page={data.page.page} pageSize={data.page.pageSize} total={data.page.total} noun="employees" />
    </div>
  );
}

export async function TeamEmployeeView({ actor, employmentId, query, config }) {
  const asked = String(first(query.month) ?? "");
  const refuse = (error) => {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "NOT_FOUND") notFound();
    throw error;
  };

  let data;
  let problem = null;
  try {
    data = await config.getEmployee(actor, employmentId, asked);
  } catch (error) {
    if (error?.code !== "VALIDATION_ERROR") refuse(error);
    problem = error.message;
    try {
      data = await config.getEmployee(actor, employmentId, "");
    } catch (inner) {
      refuse(inner);
    }
  }

  const listFilters = {
    organization: config.withOrganizations ? first(query.organization) : undefined,
    department: first(query.department),
    children: first(query.children) === "0" ? "0" : undefined,
    q: first(query.q),
    page: first(query.page),
  };
  const backQuery = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...listFilters, month: data.month === data.current ? undefined : data.month })) if (value) backQuery.set(key, String(value));
  const backHref = `${config.basePath}${backQuery.toString() ? `?${backQuery.toString()}` : ""}`;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href={backHref} label={`Back to ${config.title}`} />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Emp No {data.employee.empNo}</h1>
          <p className="text-sm text-muted-foreground">
            {data.employee.fullName}
            {data.employee.departmentName ? ` · ${data.employee.departmentName}` : ""}
            {data.rule ? ` · Grace: ${data.rule.graceDay} min a day, ${data.rule.graceMonth} min a month` : ""}
          </p>
        </div>
      </header>

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}

      <MyAttendanceToolbar
        month={data.month}
        current={data.current}
        previousMonth={data.previousMonth}
        nextMonth={data.nextMonth}
        canGoBack={data.canGoBack}
        canGoForward={data.canGoForward}
        extraParams={listFilters}
      />
      {data.outsideEmployment ? (
        <Notice>This employee was not employed during this month.</Notice>
      ) : (
        <>
          <MyAttendanceSummary summary={data.summary} />
          {!data.hasPunches && <Notice>No punches have been received for this month yet.</Notice>}
          <MyAttendanceDays rows={data.rows} empNo={data.employee.empNo} />
          <p className="text-xs text-muted-foreground">
            Statuses are worked out from the published duty plan, the punches and the attendance rules{data.rule ? ` (rule ${data.rule.code})` : ""}. They are for information.
          </p>
        </>
      )}
    </div>
  );
}
