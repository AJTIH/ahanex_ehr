"use client";

import { cn } from "cn";
import { PROJECT_ACCENTS, TASK_STATUSES } from "../constants/task-constants";
import { PROJECTS_BY_ID, TODAY } from "../data/sample-task-data";
import { addDays, diffDays, formatDay, toDate } from "../lib/task-dates";
import { PersonAvatar } from "./task-badges";

const DAY_WIDTH = 40; // px per day
const SPAN_DAYS = 28;

// Timeline (Gantt-style) view: tasks as bars across a four-week window, grouped by status.
// Window starts a few days before today so overdue work is visible. Design only — no dependency arrows yet.
export function TaskTimelineView({ tasks, onSelect }) {
  const windowStart = addDays(TODAY, -3);
  const days = Array.from({ length: SPAN_DAYS }, (_, i) => addDays(windowStart, i));
  const todayOffset = diffDays(windowStart, TODAY);

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div style={{ minWidth: 12 * 16 + SPAN_DAYS * DAY_WIDTH }}>
        <div className="flex border-b bg-muted/40 text-xs text-muted-foreground">
          <div className="w-48 shrink-0 border-r px-3 py-2 font-medium">Status</div>
          <div className="flex">
            {days.map((iso) => {
              const date = toDate(iso);
              const isFirst = date.getUTCDate() === 1 || iso === windowStart;
              return (
                <div key={iso} style={{ width: DAY_WIDTH }} className={cn("border-r px-1 py-1 text-center", iso === TODAY && "bg-primary/10 font-semibold text-primary")}>
                  <div className="text-[10px] uppercase">{isFirst ? formatDay(iso).split(" ")[1] : ""}</div>
                  <div>{date.getUTCDate()}</div>
                </div>
              );
            })}
          </div>
        </div>

        {TASK_STATUSES.map((status) => {
          const rows = tasks.filter((task) => task.status === status.code);
          return (
            <div key={status.code} className="flex border-b last:border-b-0">
              <div className="flex w-48 shrink-0 items-start gap-2 border-r px-3 py-3 text-sm font-semibold">
                <span className={cn("mt-1.5 size-2 rounded-full", status.dot)} aria-hidden />
                {status.label}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{rows.length}</span>
              </div>
              <div className="relative" style={{ width: SPAN_DAYS * DAY_WIDTH }}>
                <div className="pointer-events-none absolute inset-y-0 w-px bg-primary" style={{ left: todayOffset * DAY_WIDTH + DAY_WIDTH / 2 }} aria-hidden />
                {rows.length === 0 && <div className="h-10" />}
                {rows.map((task) => {
                  const start = Math.max(0, diffDays(windowStart, task.start ?? task.due));
                  const end = Math.min(SPAN_DAYS - 1, diffDays(windowStart, task.due));
                  if (end < 0 || start > SPAN_DAYS - 1) return null;
                  const accent = PROJECT_ACCENTS[PROJECTS_BY_ID[task.projectId]?.accent ?? 1];
                  const width = Math.max(1, end - start + 1) * DAY_WIDTH;
                  return (
                    <div key={task.id} className="relative h-10">
                      <button
                        type="button"
                        onClick={() => onSelect(task.id)}
                        title={task.title}
                        style={{ left: start * DAY_WIDTH + 2, width: width - 4 }}
                        className={cn("absolute top-1.5 flex h-7 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md px-1.5 text-left text-xs font-medium", accent.soft, task.status === "DONE" && "opacity-60")}
                      >
                        <PersonAvatar personId={task.assigneeId} size="sm" className="size-4" />
                        <span className="truncate">{task.title}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
