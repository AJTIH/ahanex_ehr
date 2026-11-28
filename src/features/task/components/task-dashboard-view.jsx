"use client";

import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { TASK_PRIORITIES, TASK_STATUSES } from "../constants/task-constants";
import { PEOPLE } from "../data/sample-task-data";
import { TODAY } from "../data/sample-task-data";
import { diffDays } from "../lib/task-dates";

const STATUS_COLORS = { TODO: "var(--muted-foreground)", IN_PROGRESS: "var(--chart-1)", BLOCKED: "var(--destructive)", DONE: "var(--chart-2)" };

// Dashboard view: four counters plus two charts, all derived from the tasks passed in (so the same view
// serves "My tasks" and a single project). Colours are theme chart tokens, so it follows light/dark.
export function TaskDashboardView({ tasks, groupBy = "status" }) {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === "DONE").length;
  const overdue = tasks.filter((t) => t.status !== "DONE" && t.due && diffDays(TODAY, t.due) < 0).length;
  const incomplete = total - completed;

  const stats = [
    { label: "Completed", value: completed, hint: "Marked done" },
    { label: "Incomplete", value: incomplete, hint: "Still open" },
    { label: "Overdue", value: overdue, hint: "Past their due date", tone: overdue > 0 ? "text-destructive" : "" },
    { label: "Total tasks", value: total, hint: "In this view" },
  ];

  const statusData = TASK_STATUSES.map((s) => ({ key: s.code, label: s.label, value: tasks.filter((t) => t.status === s.code).length, fill: STATUS_COLORS[s.code] })).filter((d) => d.value > 0);

  const barData =
    groupBy === "priority"
      ? TASK_PRIORITIES.map((p) => ({ name: p.label, value: tasks.filter((t) => t.priority === p.code).length }))
      : PEOPLE.map((p) => ({ name: p.name.split(" ")[0], value: tasks.filter((t) => t.assigneeId === p.id).length })).filter((d) => d.value > 0);
  barData.push(...(groupBy === "priority" ? [] : [{ name: "Unassigned", value: tasks.filter((t) => !t.assigneeId).length }].filter((d) => d.value > 0)));

  const statusConfig = Object.fromEntries(TASK_STATUSES.map((s) => [s.code, { label: s.label, color: STATUS_COLORS[s.code] }]));
  const barConfig = { value: { label: "Tasks", color: "var(--chart-1)" } };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label} size="sm">
            <CardHeader>
              <CardDescription>{stat.label}</CardDescription>
              <CardTitle className={`font-heading text-3xl tabular-nums ${stat.tone ?? ""}`}>{stat.value}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">{stat.hint}</CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{groupBy === "priority" ? "Tasks by priority" : "Tasks by assignee"}</CardTitle>
            <CardDescription>{groupBy === "priority" ? "How urgent the open and closed work is." : "Who is carrying the work."}</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={barConfig} className="aspect-auto h-64 w-full">
              <BarChart data={barData} margin={{ left: -16, top: 8 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel />} />
                <Bar dataKey="value" fill="var(--color-value)" radius={4} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Tasks by status</CardTitle>
            <CardDescription>Where the work stands right now.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={statusConfig} className="aspect-auto h-64 w-full">
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="key" />} />
                <Pie data={statusData} dataKey="value" nameKey="key" innerRadius={56} strokeWidth={2}>
                  {statusData.map((entry) => (
                    <Cell key={entry.key} fill={entry.fill} />
                  ))}
                </Pie>
                <ChartLegend content={<ChartLegendContent nameKey="key" />} />
              </PieChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
