"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { MONTH_NAMES, WEEKDAYS, monthGrid, toDate } from "../lib/task-dates";
import { PROJECT_ACCENTS } from "../constants/task-constants";
import { PROJECTS_BY_ID, TODAY } from "../data/sample-task-data";

// Month calendar of due dates. A hand-built grid because shadcn's Calendar needs react-day-picker, which is not
// installed (it would need approval); this one shows task chips per day, which the picker does not.
export function TaskCalendarView({ tasks, onSelect }) {
  const today = toDate(TODAY);
  const [cursor, setCursor] = useState({ year: today.getUTCFullYear(), month: today.getUTCMonth() });
  const weeks = monthGrid(cursor.year, cursor.month);

  const byDay = new Map();
  for (const task of tasks) {
    if (!task.due) continue;
    byDay.set(task.due, [...(byDay.get(task.due) ?? []), task]);
  }

  function shift(delta) {
    setCursor((current) => {
      const next = new Date(Date.UTC(current.year, current.month + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() };
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="sm" onClick={() => setCursor({ year: today.getUTCFullYear(), month: today.getUTCMonth() })}>
          Today
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" onClick={() => shift(-1)} aria-label="Previous month">
          <ChevronLeft />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" onClick={() => shift(1)} aria-label="Next month">
          <ChevronRight />
        </Button>
        <h2 className="ml-2 text-sm font-semibold">
          {MONTH_NAMES[cursor.month]} {cursor.year}
        </h2>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <div className="min-w-[44rem]">
          <div className="grid grid-cols-7 border-b bg-muted/40 text-xs font-medium text-muted-foreground">
            {WEEKDAYS.map((day) => (
              <div key={day} className="px-2 py-1.5">
                {day}
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week[0]} className="grid grid-cols-7 border-b last:border-b-0">
              {week.map((iso) => {
                const date = toDate(iso);
                const inMonth = date.getUTCMonth() === cursor.month;
                const isToday = iso === TODAY;
                const items = byDay.get(iso) ?? [];
                return (
                  <div key={iso} className={cn("flex min-h-24 flex-col gap-1 border-r p-1.5 last:border-r-0", !inMonth && "bg-muted/30")}>
                    <span
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full text-xs",
                        inMonth ? "text-foreground" : "text-muted-foreground/60",
                        isToday && "bg-primary font-semibold text-primary-foreground"
                      )}
                    >
                      {date.getUTCDate()}
                    </span>
                    {items.slice(0, 3).map((task) => {
                      const accent = PROJECT_ACCENTS[PROJECTS_BY_ID[task.projectId]?.accent ?? 1];
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => onSelect(task.id)}
                          title={task.title}
                          className={cn("cursor-pointer truncate rounded px-1.5 py-0.5 text-left text-xs font-medium", accent.soft, task.status === "DONE" && "line-through opacity-60")}
                        >
                          {task.title}
                        </button>
                      );
                    })}
                    {items.length > 3 && <span className="px-1 text-xs text-muted-foreground">+{items.length - 3} more</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
