import { notFound } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PROJECTS_BY_ID, PEOPLE_BY_ID, TODAY, tasksForProject } from "../data/sample-task-data";
import { diffDays, formatFullDay } from "../lib/task-dates";
import { AvatarStack, DueDate, HealthBadge, PersonAvatar, StatusIcon } from "../components/task-badges";
import { TaskPageHeader } from "../components/task-page-header";
import { TaskViews } from "../components/task-views";

export async function generateMetadata({ params }) {
  const { id } = await params;
  return { title: `${PROJECTS_BY_ID[id]?.name ?? "Project"} — CHAMS` };
}

export default async function ProjectPage({ params }) {
  const { id } = await params;
  const project = PROJECTS_BY_ID[id];
  if (!project) notFound();

  const tasks = tasksForProject(project.id);
  const milestones = tasks.filter((t) => t.priority === "CRITICAL" || t.priority === "HIGH").slice(0, 4);
  const done = tasks.filter((t) => t.status === "DONE").length;

  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title={project.name} description={`${project.department} · ${project.kind}`} backHref="/task/projects" backLabel="Back to projects" actions={<><HealthBadge health={project.health} /><AvatarStack personIds={project.memberIds} max={4} /></>} />

      <Tabs defaultValue="tasks" className="gap-4">
        <TabsList className="self-start">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>About this project</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <p>{project.description}</p>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Owner</dt>
                  <dd className="mt-1 flex items-center gap-2">
                    <PersonAvatar personId={project.ownerId} size="sm" />
                    {PEOPLE_BY_ID[project.ownerId]?.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Starts</dt>
                  <dd className="mt-1">{formatFullDay(project.start)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Ends</dt>
                  <dd className="mt-1">
                    {formatFullDay(project.due)}
                    <span className="block text-xs text-muted-foreground">{diffDays(TODAY, project.due)} days left</span>
                  </dd>
                </div>
              </dl>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Task progress</span>
                  <span className="tabular-nums">
                    {done}/{tasks.length} tasks done · {project.progress}%
                  </span>
                </div>
                <Progress value={project.progress} className="h-2" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Key tasks</CardTitle>
              <CardDescription>High-priority work to watch.</CardDescription>
            </CardHeader>
            <CardContent>
              {milestones.length === 0 ? (
                <p className="text-sm text-muted-foreground">No high-priority tasks.</p>
              ) : (
                <ul className="divide-y">
                  {milestones.map((task) => (
                    <li key={task.id} className="flex items-center gap-2 py-2 text-sm">
                      <StatusIcon status={task.status} />
                      <span className="min-w-0 flex-1 truncate">{task.title}</span>
                      <DueDate iso={task.due} done={task.status === "DONE"} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="tasks">
          <TaskViews tasks={tasks} showProject={false} dashboardGroupBy="status" />
        </TabsContent>
      </Tabs>
    </div>
  );
}
