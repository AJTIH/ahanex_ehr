import Link from "next/link";
import { CalendarClock, FolderPlus, Plus, Repeat, UsersRound } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PROJECT_ACCENTS } from "../constants/task-constants";
import { CURRENT_USER_ID, PEOPLE, PROJECTS, RECURRING_JOBS, TASKS, TODAY } from "../data/sample-task-data";
import { diffDays, formatFullDay } from "../lib/task-dates";
import { DueDate, PersonAvatar, ProjectChip, StatusIcon } from "../components/task-badges";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "Task — CHAMS" };

function TaskRow({ task }) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <StatusIcon status={task.status} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{task.title}</span>
        <ProjectChip projectId={task.projectId} />
      </div>
      <DueDate iso={task.due} done={task.status === "DONE"} />
      <PersonAvatar personId={task.assigneeId} size="sm" />
    </li>
  );
}

function TaskList({ tasks, empty }) {
  if (tasks.length === 0) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>;
  return <ul className="divide-y">{tasks.slice(0, 5).map((task) => <TaskRow key={task.id} task={task} />)}</ul>;
}

export default async function TaskHomePage() {
  const user = await requireUser();
  const firstName = user.displayName?.split(" ")[0] ?? "there";

  const mine = TASKS.filter((t) => t.assigneeId === CURRENT_USER_ID);
  const upcoming = mine.filter((t) => t.status !== "DONE" && diffDays(TODAY, t.due) >= 0);
  const overdue = mine.filter((t) => t.status !== "DONE" && diffDays(TODAY, t.due) < 0);
  const completed = mine.filter((t) => t.status === "DONE");
  const assignedByMe = TASKS.filter((t) => t.assignedBy === CURRENT_USER_ID || t.assigneeId !== CURRENT_USER_ID).slice(0, 6);
  const jobsDueToday = RECURRING_JOBS.filter((j) => j.active && diffDays(TODAY, j.nextRun) <= 0);

  return (
    <div className="flex flex-col gap-6">
      <TaskPageHeader
        title={`Welcome back, ${firstName}`}
        description={formatFullDay(TODAY)}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/task/teams/new">
                <UsersRound />
                New team
              </Link>
            </Button>
            <Button asChild>
              <Link href="/task/tasks/new">
                <Plus />
                Add task
              </Link>
            </Button>
          </>
        }
      />

      <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        Design preview — these screens use sample data. Real tasks, projects and recurring jobs arrive with the task engine.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Tasks I&apos;ve assigned</CardTitle>
            <CardDescription>Work handed to others, so you can see what needs chasing.</CardDescription>
            <CardAction>
              <Button asChild variant="outline" size="sm">
                <Link href="/task/tasks/new">Assign task</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <TaskList tasks={assignedByMe} empty="You haven't assigned any tasks." />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Projects</CardTitle>
            <CardDescription>Recent projects across your departments.</CardDescription>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/task/projects">View all</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            <Link
              href="/task/projects/new"
              className="flex min-h-16 items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
            >
              <span className="flex size-9 items-center justify-center rounded-lg border border-dashed">
                <FolderPlus className="size-4" />
              </span>
              Create project
            </Link>
            {PROJECTS.slice(0, 3).map((project) => {
              const open = TASKS.filter((t) => t.projectId === project.id && t.status !== "DONE" && diffDays(TODAY, t.due) <= 7).length;
              return (
                <Link key={project.id} href={`/task/projects/${project.id}`} className="flex min-h-16 items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 transition-colors hover:bg-muted">
                  <span className={`size-9 shrink-0 rounded-lg ${PROJECT_ACCENTS[project.accent].bar}`} aria-hidden />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{project.name}</span>
                    <span className="text-xs text-muted-foreground">{open} tasks due soon</span>
                  </span>
                </Link>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>My tasks</CardTitle>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/task/my-tasks">Open</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="upcoming" className="gap-2">
              <TabsList>
                <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
                <TabsTrigger value="overdue">Overdue ({overdue.length})</TabsTrigger>
                <TabsTrigger value="completed">Completed</TabsTrigger>
              </TabsList>
              <TabsContent value="upcoming">
                <TaskList tasks={upcoming} empty="Nothing coming up." />
              </TabsContent>
              <TabsContent value="overdue">
                <TaskList tasks={overdue} empty="Nothing overdue." />
              </TabsContent>
              <TabsContent value="completed">
                <TaskList tasks={completed} empty="Nothing completed yet." />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recurring jobs due</CardTitle>
            <CardDescription>Rounds and preventive maintenance that fall due today or are overdue.</CardDescription>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/task/schedules">All jobs</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {jobsDueToday.length === 0 ? (
              <p className="text-sm text-muted-foreground">No recurring jobs are due.</p>
            ) : (
              <ul className="divide-y">
                {jobsDueToday.map((job) => (
                  <li key={job.id} className="flex items-center gap-3 py-2 text-sm">
                    <Repeat className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{job.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {job.department} · {job.detail}
                      </span>
                    </div>
                    <PersonAvatar personId={job.assigneeId} size="sm" />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>People</CardTitle>
            <CardDescription>Colleagues you work with most, and their open work.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {PEOPLE.filter((p) => p.id !== CURRENT_USER_ID).slice(0, 4).map((person) => {
              const theirs = TASKS.filter((t) => t.assigneeId === person.id);
              const late = theirs.filter((t) => t.status !== "DONE" && diffDays(TODAY, t.due) < 0).length;
              return (
                <div key={person.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                  <PersonAvatar personId={person.id} />
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{person.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {person.department} · {theirs.filter((t) => t.status !== "DONE").length} open{late > 0 ? ` · ${late} overdue` : ""}
                    </span>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <CalendarClock className="size-3.5" aria-hidden />
        Dates in this preview are anchored to {formatFullDay(TODAY)}.
      </p>
    </div>
  );
}
