"use client";

import { CalendarDays, Clock, Link2, Send, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { WORK_SOURCES, lookup } from "../constants/task-constants";
import { PROJECTS_BY_ID, TASKS } from "../data/sample-task-data";
import { formatFullDay, minutesLabel } from "../lib/task-dates";
import { DueDate, LabelChip, PersonAvatar, PersonName, PriorityBadge, ProjectChip, StatusLabel } from "./task-badges";

function Row({ label, children }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2">{children}</dd>
    </div>
  );
}

// Task detail pane: the same fields as the create-task form, read-only for now (sample data).
export function TaskDetailSheet({ taskId, onClose }) {
  const task = TASKS.find((t) => t.id === taskId);
  const project = task ? PROJECTS_BY_ID[task.projectId] : null;
  const blockedBy = task?.status === "BLOCKED" ? TASKS.find((t) => t.projectId === task.projectId && t.id !== task.id && t.status !== "DONE") : null;

  return (
    <Sheet open={Boolean(task)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        {task && (
          <>
            <SheetHeader className="border-b">
              <p className="text-xs text-muted-foreground">
                {project?.name} · {task.id}
              </p>
              <SheetTitle className="font-heading text-xl leading-snug">{task.title}</SheetTitle>
              <SheetDescription className="sr-only">Details of task {task.id}</SheetDescription>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button type="button" size="sm" variant="outline" onClick={() => toast.info("Design preview", { description: "Completing tasks arrives with the task engine." })}>
                  Mark complete
                </Button>
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-4 p-4">
              <dl className="flex flex-col">
                <Row label="Status">
                  <StatusLabel status={task.status} />
                </Row>
                <Row label="Assignee">
                  <PersonAvatar personId={task.assigneeId} size="sm" />
                  <PersonName personId={task.assigneeId} />
                </Row>
                <Row label="Assigned by">
                  <PersonAvatar personId={task.assignedBy} size="sm" />
                  <PersonName personId={task.assignedBy} />
                  <span className="text-xs text-muted-foreground">· {lookup(WORK_SOURCES, task.source).label}</span>
                </Row>
                <Row label="Due date">
                  <DueDate iso={task.due} done={task.status === "DONE"} />
                  <span className="text-xs text-muted-foreground">{formatFullDay(task.due)}</span>
                </Row>
                <Row label="Priority">
                  <PriorityBadge priority={task.priority} />
                </Row>
                <Row label="Project">
                  <ProjectChip projectId={task.projectId} />
                </Row>
                <Row label="Labels">
                  <span className="flex flex-wrap gap-1">
                    {task.labels.map((label) => (
                      <LabelChip key={label}>{label}</LabelChip>
                    ))}
                  </span>
                </Row>
                <Row label="Dependencies">
                  {blockedBy ? (
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <Link2 className="size-3.5 text-destructive" aria-hidden />
                      Blocked by <span className="font-medium">{blockedBy.title}</span>
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">None</span>
                  )}
                </Row>
                <Row label="Estimated time">
                  <Clock className="size-3.5 text-muted-foreground" aria-hidden />
                  {minutesLabel(task.estimateMinutes) || "—"}
                </Row>
                <Row label="Actual time">
                  <Timer className="size-3.5 text-muted-foreground" aria-hidden />
                  <span className="text-muted-foreground">Not logged</span>
                  <Button type="button" size="xs" variant="outline" className="ml-auto" onClick={() => toast.info("Design preview", { description: "The timer arrives with timesheets." })}>
                    Start timer
                  </Button>
                </Row>
              </dl>

              <Separator />

              <section className="flex flex-col gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
                  Subtasks
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {task.subtasks[0]}/{task.subtasks[1]}
                  </span>
                </h3>
                {task.subtasks[1] === 0 ? (
                  <p className="text-xs text-muted-foreground">No subtasks.</p>
                ) : (
                  <ul className="flex flex-col gap-1 text-sm">
                    {Array.from({ length: task.subtasks[1] }, (_, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span className={i < task.subtasks[0] ? "size-2 rounded-full bg-chart-2" : "size-2 rounded-full bg-muted-foreground/40"} aria-hidden />
                        <span className={i < task.subtasks[0] ? "text-muted-foreground line-through" : ""}>Step {i + 1}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <Separator />

              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Comments</h3>
                <Textarea placeholder="Add a comment or @mention a colleague" rows={3} />
                <Button type="button" size="sm" className="self-end" onClick={() => toast.info("Design preview", { description: "Comments arrive with the task engine." })}>
                  <Send />
                  Comment
                </Button>
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
