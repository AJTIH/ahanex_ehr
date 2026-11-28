import { CreateProjectForm } from "../components/create-project-form";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "New project — CHAMS" };

export default function CreateProjectPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="New project" description="Name it, pick the owner and the dates." backHref="/task/projects" backLabel="Back to projects" />
      <CreateProjectForm />
    </div>
  );
}
