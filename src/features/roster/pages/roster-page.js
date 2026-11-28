import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { rosterQueryService } from "@/features/roster/services/rosterQueryService";
import { gridQuerySchema } from "@/features/roster/validations/roster-validation";
import { RosterWorkspace } from "@/features/roster/components/roster-workspace";

export const metadata = { title: "Duty roster — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};
// The month of today in the campus time zone, "YYYY-MM".
const currentMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()).slice(0, 7);

// HRM -> Attendance -> Duty roster: a department's planned duty codes, a month or a range of at most 31 days, employees down the left
// and days across. The URL holds the choice (department, mode, month | from + to, q, page) so the SERVER loads one bounded page of
// employees; a bad value never errors the page (it falls back to the current month and says what was wrong). The menu opens with
// HR.ROSTER.ACCESS; the service needs HR.ROSTER.VIEW for the chosen department and decides what the actor may edit or publish.
export default async function RosterPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.ROSTER.ACCESS");
  const query = (await searchParams) ?? {};

  const departmentId = idOf(query.department);
  const mode = first(query.mode) === "range" ? "range" : "month";
  const monthParam = String(first(query.month) ?? "");
  const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : currentMonth();
  const from = String(first(query.from) ?? "");
  const to = String(first(query.to) ?? "");
  const q = String(first(query.q) ?? "").trim().slice(0, 60);
  const page = parsePage(query.page);

  let departments;
  let grid = null;
  let problem = null;
  try {
    departments = await rosterQueryService.listDepartments(actor);
    if (departmentId) {
      const raw = { departmentId, mode, month, from, to, page, q };
      const parsed = gridQuerySchema.safeParse(raw);
      if (parsed.success) grid = await rosterQueryService.getGrid(actor, raw);
      else problem = parsed.error.issues[0]?.message ?? "Check the dates.";
    }
  } catch (error) {
    if (error?.code === "FORBIDDEN" || error?.code === "NOT_FOUND") forbidden();
    throw error;
  }

  const selected = { departmentId: departmentId ?? null, mode, month, from, to, q };
  const pagerParams = { department: departmentId, mode, month: mode === "month" ? month : undefined, from: mode === "range" ? from : undefined, to: mode === "range" ? to : undefined, q };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Duty roster</h1>
          <p className="text-sm text-muted-foreground">
            Plan the duty code of each employee for every day. Changes are saved as a draft; the department head publishes the month, and it locks after the attendance cut-off.
          </p>
        </div>
      </header>

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <RosterWorkspace
        key={JSON.stringify([departmentId, mode, month, from, to, q, page])}
        departments={departments.map((d) => ({ id: d.id, name: d.name, organizationId: d.organizationId, organizationName: d.organizationName }))}
        selected={selected}
        grid={grid}
        pagerParams={pagerParams}
      />
    </div>
  );
}
