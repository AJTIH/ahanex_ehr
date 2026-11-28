import { CreateTeamForm } from "../components/create-team-form";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "New team — CHAMS" };

export default function CreateTeamPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="Create a new team" description="Group a department's people, projects and queue." backHref="/task" backLabel="Back to Task home" />
      <CreateTeamForm />
    </div>
  );
}
