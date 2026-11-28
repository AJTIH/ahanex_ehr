"use client";

import { MessageSquare, GitBranch, Plus } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { TASK_STATUSES, PROJECT_ACCENTS } from "../constants/task-constants";
import { PROJECTS_BY_ID } from "../data/sample-task-data";
import { DueDate, LabelChip, PersonAvatar, PriorityBadge, StatusIcon } from "./task-badges";

// Board view: one column per status; cards open the detail pane. Design only — dragging a card
// between columns arrives with the task engine (it changes status through a server round trip).
export function TaskBoardView({ tasks, selectedId, onSelect }) {
  return (
    <div className="flex gap-4 overflow-x-auto pb-2">
      {TASK_STATUSES.map((status) => {
        const rows = tasks.filter((task) => task.status === status.code);
        return (
          <section key={status.code} className="flex w-72 shrink-0 flex-col gap-2 sm:w-80" aria-label={status.label}>
            <header className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm font-semibold">
              <span className={cn("size-2 rounded-full", status.dot)} aria-hidden />
              {status.label}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{rows.length}</span>
            </header>

            <div className="flex flex-col gap-2">
              {rows.map((task) => {
                const accent = PROJECT_ACCENTS[PROJECTS_BY_ID[task.projectId]?.accent ?? 1];
                return (
                  <Card
                    key={task.id}
                    size="sm"
                    className={cn("cursor-pointer border-l-4 transition-shadow hover:shadow-md", accent.border, selectedId === task.id && "ring-2 ring-primary")}
                  >
                    <CardContent className="p-0">
                      <button type="button" onClick={() => onSelect(task.id)} className="flex w-full cursor-pointer flex-col gap-2 px-3 py-0.5 text-left">
                        <span className="flex items-start gap-2 text-sm">
                          <StatusIcon status={task.status} className="mt-0.5" />
                          <span className={cn(task.status === "DONE" && "text-muted-foreground line-through")}>{task.title}</span>
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {task.labels.map((label) => (
                            <LabelChip key={label}>{label}</LabelChip>
                          ))}
                          <PriorityBadge priority={task.priority} />
                        </span>
                        <span className="flex items-center gap-2">
                          <PersonAvatar personId={task.assigneeId} size="sm" />
                          <DueDate iso={task.due} done={task.status === "DONE"} />
                          <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                            {task.subtasks[1] > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <GitBranch className="size-3" aria-hidden />
                                {task.subtasks[0]}/{task.subtasks[1]}
                              </span>
                            )}
                            {task.comments > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <MessageSquare className="size-3" aria-hidden />
                                {task.comments}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    </CardContent>
                  </Card>
                );
              })}
              <Button asChild variant="ghost" size="sm" className="justify-start text-muted-foreground">
                <Link href="/task/tasks/new">
                  <Plus />
                  Add task
                </Link>
              </Button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
