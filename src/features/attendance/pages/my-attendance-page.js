import { BackButton } from "@/components/common/back-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { myAttendanceService } from "@/features/attendance/services/myAttendanceService";
import { MyAttendanceToolbar } from "@/features/attendance/components/my-attendance-toolbar";
import { MyAttendanceSummary } from "@/features/attendance/components/my-attendance-summary";
import { MyAttendanceDays } from "@/features/attendance/components/my-attendance-days";

export const metadata = { title: "My attendance — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);

function Notice({ children }) {
  return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

// HRM -> Attendance -> My attendance: the signed-in employee's own punches against their published duty plan, month by month. The URL holds only the month
// (?month=YYYY-MM); who the person is comes from the login, never from the URL. A bad month does not break the page: it says what is allowed and shows
// the current month. The menu opens with HR.MYATTEND.ACCESS.
export default async function MyAttendancePage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.MYATTEND.ACCESS");
  const query = (await searchParams) ?? {};
  const asked = String(first(query.month) ?? "");

  let data;
  let problem = null;
  try {
    data = await myAttendanceService.getMonth(actor, asked);
  } catch (error) {
    if (error?.code !== "VALIDATION_ERROR") throw error;
    problem = error.message;
    data = await myAttendanceService.getMonth(actor, "");
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">My attendance</h1>
          {data.state === "OK" ? (
            <p className="text-sm text-muted-foreground">
              Emp No {data.employee.empNo} · {data.employee.fullName}
              {data.rule ? ` · Grace: ${data.rule.graceDay} min a day, ${data.rule.graceMonth} min a month` : ""}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Your punches against your duty plan.</p>
          )}
        </div>
      </header>

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}

      {data.state === "NOT_LINKED" && <Notice>Your login is not linked to an employee record yet. Ask HR to link it.</Notice>}
      {data.state === "NO_EMPLOYMENT" && <Notice>There is no active employment on your record, so there is no attendance to show.</Notice>}

      {data.state === "OK" && (
        <>
          <MyAttendanceToolbar month={data.month} current={data.current} previousMonth={data.previousMonth} nextMonth={data.nextMonth} canGoBack={data.canGoBack} canGoForward={data.canGoForward} />
          {data.outsideEmployment ? (
            <Notice>You were not employed during this month.</Notice>
          ) : (
            <>
              <MyAttendanceSummary summary={data.summary} />
              {!data.hasPunches && <Notice>No punches have been received for this month yet.</Notice>}
              <MyAttendanceDays rows={data.rows} empNo={data.employee.empNo} canRequest />
              <p className="text-xs text-muted-foreground">
                Statuses are worked out from your published duty plan, your punches and the attendance rules
                {data.rule ? ` (rule ${data.rule.code})` : ""}. They are for your information; a missed punch or an absence can be put right with a missed-punch request (open the day), and My requests lists your requests.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
