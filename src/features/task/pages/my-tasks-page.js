import { CURRENT_USER_ID, TASKS } from "../data/sample-task-data";
import { PersonAvatar } from "../components/task-badges";
import { TaskPageHeader } from "../components/task-page-header";
import { TaskViews } from "../components/task-views";

export const metadata = { title: "My tasks — CHAMS" };

export default function MyTasksPage() {
  const mine = TASKS.filter((task) => task.assigneeId === CURRENT_USER_ID || task.assignedBy === CURRENT_USER_ID);

  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="My tasks" description="Everything assigned to you or by you, across projects and departments.">
        <span className="pt-1">
          <PersonAvatar personId={CURRENT_USER_ID} size="sm" />
        </span>
      </TaskPageHeader>
      <TaskViews tasks={mine} dashboardGroupBy="priority" />
    </div>
  );
}
