import { TaskPageHeader } from "../components/task-page-header";
import { TimesheetView } from "../components/timesheet-view";

export const metadata = { title: "Timesheets — CHAMS" };

export default function TimesheetsPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="Timesheets" description="Time logged against tasks and projects, by week." />
      <TimesheetView />
    </div>
  );
}
