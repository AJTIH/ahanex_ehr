import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { parsePage } from "@/lib/pagination";
import { attendanceReportService } from "@/features/attendance/services/attendanceReportService";
import { TeamAttendanceToolbar } from "@/features/attendance/components/team-attendance-toolbar";
import { AttendanceSheetActions } from "@/features/attendance/components/attendance-sheet-actions";
import { AttendanceSheetTable } from "@/features/attendance/components/attendance-sheet-table";
import { buildSheetModel } from "@/features/attendance/rules/sheet-model";
import { sheetScopeText } from "@/features/attendance/lib/sheet-names";

// The Sheet view of the Attendance report (HRM -> Attendance -> Attendance report, ?view=sheet): the month as a grid - one row per employee, one column per
// day with the HR code, and the totals at the right - for the whole campus, an organization, a department or its child departments. The URL holds the
// choice (same names as the Summary view) so the SERVER works out one bounded page of people. A bad value never errors the page; a refusal becomes 403 / a notice.
const first = (value) => (Array.isArray(value) ? value[0] : value);
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

export async function AttendanceSheetView({ actor, query, basePath = "/hr/attendance-report" }) {
  const raw = {
    organizationId: idOf(query.organization),
    departmentId: idOf(query.department),
    includeChildren: first(query.children) !== "0",
    q: String(first(query.q) ?? "").trim().slice(0, 60),
    page: parsePage(query.page),
  };
  const month = String(first(query.month) ?? "");

  let data;
  let problem = null;
  try {
    data = await attendanceReportService.getSheet(actor, raw, month);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "NOT_FOUND") {
      problem = "That organization or department is not available to you.";
      data = await attendanceReportService.getSheet(actor, { ...raw, organizationId: undefined, departmentId: undefined, page: 1 }, month);
    } else if (error?.code === "VALIDATION_ERROR") {
      problem = error.message;
      data = await attendanceReportService.getSheet(actor, raw, "");
    } else throw error;
  }

  const keep = {
    organization: data.selected.organizationId ?? undefined,
    department: data.selected.departmentId ?? undefined,
    children: data.selected.includeChildren ? undefined : "0",
    month: data.month === data.current ? undefined : data.month,
    q: data.selected.q || undefined,
  };
  const queryText = new URLSearchParams(Object.entries(keep).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();
  const scopeText = sheetScopeText(data);
  const model = buildSheetModel(data, { scopeText });

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2 print:hidden">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Attendance report</h1>
          <p className="text-sm text-muted-foreground">The month as a sheet: every employee, every day, with the totals. Leave the organization and department empty for the whole campus.</p>
        </div>
      </header>
      <div className="hidden print:block">
        <h1 className="text-lg font-bold">
          Attendance sheet - {model.monthLabel}
        </h1>
        <p className="text-sm">{scopeText}</p>
      </div>

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}

      <div className="print:hidden">
        <TeamAttendanceToolbar
          key={JSON.stringify([data.selected, data.month])}
          view="sheet"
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
      </div>
      <AttendanceSheetActions basePath={basePath} query={queryText} view="sheet" />
      <AttendanceSheetTable model={model} />
      <div className="print:hidden">
        <Pager basePath={basePath} params={{ ...keep, view: "sheet" }} page={data.page.page} pageSize={data.page.pageSize} total={data.page.total} noun="employees" />
      </div>
    </div>
  );
}
