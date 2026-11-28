import { CreateTaskForm } from "../components/create-task-form";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "Add task — CHAMS" };

export default async function CreateTaskPage({ searchParams }) {
  const { project } = await searchParams;
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="Add task" description="Raise work for yourself or another team." backHref="/task/my-tasks" backLabel="Back to my tasks" />
      <CreateTaskForm defaultProjectId={typeof project === "string" ? project : ""} />
    </div>
  );
}
