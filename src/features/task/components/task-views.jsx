"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, ChartColumn, GanttChart, KanbanSquare, List, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TASK_PRIORITIES } from "../constants/task-constants";
import { TaskBoardView } from "./task-board-view";
import { TaskCalendarView } from "./task-calendar-view";
import { TaskDashboardView } from "./task-dashboard-view";
import { TaskDetailSheet } from "./task-detail-sheet";
import { TaskListView } from "./task-list-view";
import { TaskTimelineView } from "./task-timeline-view";

const ALL = "ALL";

// The five views of a set of tasks (List, Board, Calendar, Timeline, Dashboard) with one shared toolbar
// and one detail pane. Used by "My tasks" and by a single project's page.
export function TaskViews({ tasks, showProject = true, dashboardGroupBy = "status" }) {
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState(ALL);
  const [selectedId, setSelectedId] = useState(null);

  const needle = query.trim().toLowerCase();
  const visible = tasks.filter(
    (task) => (priority === ALL || task.priority === priority) && (needle === "" || task.title.toLowerCase().includes(needle) || task.id.toLowerCase().includes(needle))
  );

  return (
    <Tabs defaultValue="list" className="gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <TabsList className="self-start">
          <TabsTrigger value="list">
            <List /> List
          </TabsTrigger>
          <TabsTrigger value="board">
            <KanbanSquare /> Board
          </TabsTrigger>
          <TabsTrigger value="calendar">
            <CalendarDays /> Calendar
          </TabsTrigger>
          <TabsTrigger value="timeline">
            <GanttChart /> Timeline
          </TabsTrigger>
          <TabsTrigger value="dashboard">
            <ChartColumn /> Dashboard
          </TabsTrigger>
        </TabsList>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks" className="pl-8" aria-label="Search tasks" />
          </div>
          <Select value={priority} onValueChange={setPriority}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by priority">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All priorities</SelectItem>
              {TASK_PRIORITIES.map((p) => (
                <SelectItem key={p.code} value={p.code}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button asChild>
            <Link href="/task/tasks/new">
              <Plus />
              Add task
            </Link>
          </Button>
        </div>
      </div>

      <TabsContent value="list">
        <TaskListView tasks={visible} selectedId={selectedId} onSelect={setSelectedId} showProject={showProject} />
      </TabsContent>
      <TabsContent value="board">
        <TaskBoardView tasks={visible} selectedId={selectedId} onSelect={setSelectedId} />
      </TabsContent>
      <TabsContent value="calendar">
        <TaskCalendarView tasks={visible} onSelect={setSelectedId} />
      </TabsContent>
      <TabsContent value="timeline">
        <TaskTimelineView tasks={visible} onSelect={setSelectedId} />
      </TabsContent>
      <TabsContent value="dashboard">
        <TaskDashboardView tasks={visible} groupBy={dashboardGroupBy} />
      </TabsContent>

      <TaskDetailSheet taskId={selectedId} onClose={() => setSelectedId(null)} />
    </Tabs>
  );
}
