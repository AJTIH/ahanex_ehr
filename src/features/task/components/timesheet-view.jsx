"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PEOPLE, PROJECTS_BY_ID, TIMESHEET_ROWS, TIMESHEET_WEEK_START, TODAY } from "../data/sample-task-data";
import { addDays, formatDay, minutesLabel } from "../lib/task-dates";
import { PersonAvatar, ProjectDot } from "./task-badges";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sum = (values) => values.reduce((total, value) => total + value, 0);

function WeekSheet({ weekStart, showWeekends }) {
  const dayCount = showWeekends ? 7 : 5;
  const days = Array.from({ length: dayCount }, (_, i) => addDays(weekStart, i));
  const dayTotals = days.map((_, i) => sum(TIMESHEET_ROWS.flatMap((row) => row.entries.map((entry) => entry.minutes[i]))));
  const weekTotal = sum(dayTotals);

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="min-w-56">Name</TableHead>
            {days.map((iso, i) => (
              <TableHead key={iso} className={cn("text-right whitespace-nowrap", iso === TODAY && "text-primary")}>
                {DAY_NAMES[i]}, {formatDay(iso)}
              </TableHead>
            ))}
            <TableHead className="text-right">Total time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {TIMESHEET_ROWS.flatMap((row) => {
            const project = PROJECTS_BY_ID[row.projectId];
            const projectTotals = days.map((_, i) => sum(row.entries.map((entry) => entry.minutes[i])));
            return [
              <TableRow key={row.projectId} className="bg-muted/30 font-medium">
                <TableCell>
                  <span className="inline-flex items-center gap-2">
                    <ProjectDot projectId={row.projectId} />
                    {project?.name}
                  </span>
                </TableCell>
                {projectTotals.map((minutes, i) => (
                  <TableCell key={days[i]} className="text-right tabular-nums">
                    {minutesLabel(minutes) || "0h 00m"}
                  </TableCell>
                ))}
                <TableCell className="text-right font-semibold tabular-nums">{minutesLabel(sum(projectTotals)) || "0h 00m"}</TableCell>
              </TableRow>,
              ...row.entries.map((entry, index) => (
                <TableRow key={`${row.projectId}-${index}`}>
                  <TableCell className={cn("pl-8", index === 0 && "text-muted-foreground")}>{entry.label}</TableCell>
                  {days.map((iso, i) => (
                    <TableCell key={iso} className="text-right text-sm tabular-nums">
                      {minutesLabel(entry.minutes[i])}
                    </TableCell>
                  ))}
                  <TableCell className="text-right text-sm tabular-nums">{minutesLabel(sum(entry.minutes.slice(0, dayCount))) || "0h 00m"}</TableCell>
                </TableRow>
              )),
            ];
          })}
          <TableRow className="font-semibold hover:bg-transparent">
            <TableCell>Total</TableCell>
            {dayTotals.map((minutes, i) => (
              <TableCell key={days[i]} className="text-right tabular-nums">
                {minutesLabel(minutes) || "0h 00m"}
              </TableCell>
            ))}
            <TableCell className="text-right tabular-nums">{minutesLabel(weekTotal) || "0h 00m"}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );
}

// Timesheets: a week of logged time per project and task, plus a manager's review tab.
export function TimesheetView() {
  const [weekStart, setWeekStart] = useState(TIMESHEET_WEEK_START);
  const [showWeekends, setShowWeekends] = useState(false);

  const preview = () => toast.info("Design preview", { description: "Submitting time for approval arrives with timesheets in the task engine." });

  return (
    <Tabs defaultValue="mine" className="gap-4">
      <TabsList className="self-start">
        <TabsTrigger value="mine">My timesheet</TabsTrigger>
        <TabsTrigger value="review">Time review</TabsTrigger>
      </TabsList>

      <TabsContent value="mine" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="Previous week">
            <ChevronLeft />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="Next week">
            <ChevronRight />
          </Button>
          <span className="text-sm font-medium">
            {formatDay(weekStart)} – {formatDay(addDays(weekStart, 6))}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Switch id="show-weekends" checked={showWeekends} onCheckedChange={setShowWeekends} />
            <Label htmlFor="show-weekends" className="text-sm font-normal">
              Show weekends
            </Label>
            <Button type="button" size="sm" onClick={preview}>
              Submit
            </Button>
          </div>
        </div>
        <WeekSheet weekStart={weekStart} showWeekends={showWeekends} />
      </TabsContent>

      <TabsContent value="review">
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Person</TableHead>
                <TableHead>Department</TableHead>
                <TableHead className="text-right">Week total</TableHead>
                <TableHead className="text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {PEOPLE.slice(0, 5).map((person, i) => (
                <TableRow key={person.id}>
                  <TableCell>
                    <span className="inline-flex items-center gap-2">
                      <PersonAvatar personId={person.id} size="sm" />
                      {person.name}
                    </span>
                  </TableCell>
                  <TableCell>{person.department}</TableCell>
                  <TableCell className="text-right tabular-nums">{minutesLabel([300, 1260, 2040, 1800, 600][i])}</TableCell>
                  <TableCell className="text-right">
                    <Button type="button" size="xs" variant="outline" onClick={preview}>
                      {i % 2 === 0 ? "Approve" : "Review"}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </TabsContent>
    </Tabs>
  );
}
