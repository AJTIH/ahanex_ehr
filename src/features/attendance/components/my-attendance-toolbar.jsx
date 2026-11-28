"use client";

import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { monthLabel } from "@/features/roster/constants/roster-text";
import { FIRST_MONTH } from "@/features/attendance/rules/month-view";

// Month choice of My attendance (and of one employee's month in Team attendance): previous / next buttons, a month field, and "This month". Choosing puts the month in the URL, so the SERVER works the
// month out; nothing is computed here. `month` / `current` are 'YYYY-MM'; the buttons are off at the first month the employee may open (`canGoBack`)
// and at the current month (`canGoForward`).
export function MyAttendanceToolbar({ month, current, previousMonth, nextMonth, canGoBack, canGoForward, extraParams = {} }) {
  const router = useRouter();
  const pathname = usePathname();
  // `extraParams` are other filters of the page to keep (Team attendance keeps its department and search when it moves between months).
  const go = (next) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(extraParams)) if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
    if (next !== current) query.set("month", next);
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  };

  return (
    <div className="flex flex-wrap items-end gap-2" role="search" aria-label="Choose the month">
      <Button type="button" variant="outline" size="icon" aria-label="Previous month" disabled={!canGoBack} onClick={() => go(previousMonth)}>
        <ChevronLeft />
      </Button>
      <Field className="w-44 gap-1">
        <FieldLabel htmlFor="my-attendance-month" className="text-xs">Month</FieldLabel>
        <Input
          id="my-attendance-month"
          type="month"
          value={month}
          min={FIRST_MONTH}
          max={current}
          onChange={(event) => {
            const value = event.target.value;
            if (/^\d{4}-\d{2}$/.test(value) && value >= FIRST_MONTH && value <= current) go(value);
          }}
        />
      </Field>
      <Button type="button" variant="outline" size="icon" aria-label="Next month" disabled={!canGoForward} onClick={() => go(nextMonth)}>
        <ChevronRight />
      </Button>
      {month !== current && (
        <Button type="button" variant="ghost" onClick={() => go(current)}>
          This month
        </Button>
      )}
      <p className="pb-2 text-sm font-medium" aria-live="polite">{monthLabel(month)}</p>
    </div>
  );
}
