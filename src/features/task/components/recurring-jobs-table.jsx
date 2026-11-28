"use client";

import { useState } from "react";
import { Pause, Play } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { JOB_TYPES, RECURRENCE_FREQUENCIES, lookup } from "../constants/task-constants";
import { DEPARTMENTS, TODAY } from "../data/sample-task-data";
import { diffDays, dueLabel, formatDay } from "../lib/task-dates";
import { PersonAvatar, PersonName } from "./task-badges";

const ALL = "ALL";

// Recurring jobs: daily rounds and preventive maintenance. Filters by kind and department; the active switch is
// local-only in this design preview.
export function RecurringJobsTable({ jobs }) {
  const [type, setType] = useState(ALL);
  const [department, setDepartment] = useState(ALL);
  const [active, setActive] = useState(() => Object.fromEntries(jobs.map((job) => [job.id, job.active])));

  const rows = jobs.filter((job) => (type === ALL || job.type === type) && (department === ALL || job.department === department));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter by kind of job">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All kinds</SelectItem>
            {JOB_TYPES.map((t) => (
              <SelectItem key={t.code} value={t.code}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={department} onValueChange={setDepartment}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter by department">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All departments</SelectItem>
            {DEPARTMENTS.map((d) => (
              <SelectItem key={d} value={d}>
                {d}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No recurring jobs match these filters.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Job</TableHead>
                <TableHead className="max-md:hidden">Department</TableHead>
                <TableHead>Repeats</TableHead>
                <TableHead>Next run</TableHead>
                <TableHead className="max-lg:hidden">Last result</TableHead>
                <TableHead>Assignee</TableHead>
                <TableHead className="text-right">Active</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((job) => {
                const overdue = diffDays(TODAY, job.nextRun) < 0 || job.lastResult === "Overdue";
                return (
                  <TableRow key={job.id} className={active[job.id] ? "" : "opacity-60"}>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium">{job.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {lookup(JOB_TYPES, job.type).label} · {job.location}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="max-md:hidden">{job.department}</TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="text-sm">{lookup(RECURRENCE_FREQUENCIES, job.frequency).label}</span>
                        <span className="text-xs text-muted-foreground">{job.detail}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap">
                      {active[job.id] ? (
                        <>
                          {dueLabel(job.nextRun, TODAY)}
                          <span className="block text-xs text-muted-foreground">{formatDay(job.nextRun)}</span>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-muted-foreground">
                          <Pause className="size-3" aria-hidden />
                          Paused
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="max-lg:hidden">
                      <Badge variant={overdue ? "destructive" : "secondary"}>{job.lastResult}</Badge>
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-2 text-sm">
                        <PersonAvatar personId={job.assigneeId} size="sm" />
                        <PersonName personId={job.assigneeId} className="max-md:hidden" />
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Switch
                        checked={active[job.id]}
                        onCheckedChange={(next) => setActive((current) => ({ ...current, [job.id]: next }))}
                        aria-label={`${active[job.id] ? "Pause" : "Resume"} ${job.name}`}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <Button type="button" variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={() => toast.info("Design preview", { description: "Run history opens here once jobs generate real tasks." })}>
        <Play />
        View run history
      </Button>
    </div>
  );
}
