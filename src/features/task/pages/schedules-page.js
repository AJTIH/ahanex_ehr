import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RECURRING_JOBS, TODAY } from "../data/sample-task-data";
import { diffDays } from "../lib/task-dates";
import { RecurringJobsTable } from "../components/recurring-jobs-table";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "Recurring jobs — CHAMS" };

export default function SchedulesPage() {
  const active = RECURRING_JOBS.filter((j) => j.active);
  const dueToday = active.filter((j) => diffDays(TODAY, j.nextRun) === 0).length;
  const overdue = active.filter((j) => j.lastResult === "Overdue" || diffDays(TODAY, j.nextRun) < 0).length;

  const stats = [
    { label: "Active jobs", value: active.length },
    { label: "Due today", value: dueToday },
    { label: "Overdue", value: overdue, tone: overdue > 0 ? "text-destructive" : "" },
  ];

  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader
        title="Recurring jobs"
        description="Daily rounds, preventive maintenance and periodic reports. Each run creates a task for the assignee."
        actions={
          <Button asChild>
            <Link href="/task/schedules/new">
              <Plus />
              New recurring job
            </Link>
          </Button>
        }
      />
      <div className="grid grid-cols-3 gap-3">
        {stats.map((stat) => (
          <Card key={stat.label} size="sm">
            <CardHeader>
              <CardDescription>{stat.label}</CardDescription>
              <CardTitle className={`font-heading text-3xl tabular-nums ${stat.tone ?? ""}`}>{stat.value}</CardTitle>
            </CardHeader>
            <CardContent className="sr-only">{stat.label}</CardContent>
          </Card>
        ))}
      </div>
      <RecurringJobsTable jobs={RECURRING_JOBS} />
    </div>
  );
}
