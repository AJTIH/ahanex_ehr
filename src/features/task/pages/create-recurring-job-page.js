import { CreateRecurringJobForm } from "../components/create-recurring-job-form";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "New recurring job — CHAMS" };

export default function CreateRecurringJobPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="New recurring job" description="Set up a round or preventive-maintenance job once; it creates the tasks." backHref="/task/schedules" backLabel="Back to recurring jobs" />
      <CreateRecurringJobForm />
    </div>
  );
}
