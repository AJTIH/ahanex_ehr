"use client";

import { ChevronDown, MessageSquare, GitBranch } from "lucide-react";
import { cn } from "cn";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { TASK_STATUSES } from "../constants/task-constants";
import { DueDate, PersonAvatar, PriorityBadge, ProjectChip, StatusIcon } from "./task-badges";

// List view: tasks grouped by status in collapsible sections. Each row opens the detail pane.
export function TaskListView({ tasks, selectedId, onSelect, showProject = true }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="hidden grid-cols-[minmax(0,1fr)_9rem_6rem_7rem_2rem] gap-3 border-b px-3 pb-2 text-xs font-medium text-muted-foreground md:grid">
        <span>Name</span>
        <span>{showProject ? "Project" : "Labels"}</span>
        <span>Priority</span>
        <span>Due</span>
        <span className="sr-only">Assignee</span>
      </div>

      {TASK_STATUSES.map((status) => {
        const rows = tasks.filter((task) => task.status === status.code);
        return (
          <Collapsible key={status.code} defaultOpen={status.code !== "DONE"} className="group/section">
            <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-semibold hover:bg-muted/60">
              <ChevronDown className="size-4 transition-transform group-data-[state=closed]/section:-rotate-90" aria-hidden />
              <span className={cn("size-2 rounded-full", status.dot)} aria-hidden />
              {status.label}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{rows.length}</span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              {rows.length === 0 ? (
                <p className="px-9 py-2 text-xs text-muted-foreground">Nothing here.</p>
              ) : (
                <ul className="flex flex-col">
                  {rows.map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(task.id)}
                        aria-current={selectedId === task.id}
                        className={cn(
                          "grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60 md:grid-cols-[minmax(0,1fr)_9rem_6rem_7rem_2rem]",
                          selectedId === task.id && "bg-primary/10 hover:bg-primary/10"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <StatusIcon status={task.status} />
                          <span className={cn("truncate", task.status === "DONE" && "text-muted-foreground line-through")}>{task.title}</span>
                          {task.subtasks[1] > 0 && (
                            <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
                              <GitBranch className="size-3" aria-hidden />
                              {task.subtasks[0]}/{task.subtasks[1]}
                            </span>
                          )}
                          {task.comments > 0 && (
                            <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
                              <MessageSquare className="size-3" aria-hidden />
                              {task.comments}
                            </span>
                          )}
                        </span>
                        <span className="hidden min-w-0 md:block">
                          {showProject ? <ProjectChip projectId={task.projectId} /> : <span className="truncate text-xs text-muted-foreground">{task.labels.join(", ")}</span>}
                        </span>
                        <span className="hidden md:block">
                          <PriorityBadge priority={task.priority} />
                        </span>
                        <DueDate iso={task.due} done={task.status === "DONE"} className="justify-self-end md:justify-self-start" />
                        <span className="hidden justify-self-end md:block">
                          <PersonAvatar personId={task.assigneeId} size="sm" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </div>
  );
}
