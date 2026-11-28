"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { monthLabel } from "@/features/roster/constants/roster-text";
import { FIRST_MONTH } from "@/features/attendance/rules/month-view";

// Organization (HR's Attendance report only), department, child departments, month and search of Team attendance and the Attendance report. Choosing puts
// everything in the URL, so the SERVER works the team out; nothing is filtered in the browser (the organization only narrows the department list shown).
// `organizations` is [{ id, name }] (empty = no organization picker); `departments` is the picker list from the service (depth-first, with `depth` and
// `headed`); `selected` is { organizationId | null, departmentId | null, includeChildren, q }. A change always goes back to page 1.
const ALL = "all";

// `minMonth` / `maxMonth` bound the month picker (default January 2020 .. the current month, as the attendance screens need; the leave screens widen or narrow them).
export function TeamAttendanceToolbar({ organizations = [], departments, selected, month, current, previousMonth, nextMonth, canGoBack, canGoForward, minMonth = FIRST_MONTH, maxMonth, view }) {
  const lastMonth = maxMonth ?? current;
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(selected.q ?? "");

  function go(next = {}) {
    const v = { organizationId: selected.organizationId ?? null, departmentId: selected.departmentId, includeChildren: selected.includeChildren, month, q, ...next };
    const query = new URLSearchParams();
    if (v.organizationId) query.set("organization", String(v.organizationId));
    if (v.departmentId) query.set("department", String(v.departmentId));
    if (v.includeChildren === false) query.set("children", "0");
    if (v.month && v.month !== current) query.set("month", v.month);
    if (String(v.q ?? "").trim()) query.set("q", String(v.q).trim());
    if (view) query.set("view", view); // the Attendance report keeps its Sheet view when the choice changes
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  // With an organization chosen only its departments are offered. Departments of different organizations can share a name: that name then carries its organization.
  const offered = selected.organizationId ? departments.filter((d) => d.organizationId === selected.organizationId) : departments;
  const nameCount = new Map();
  for (const d of offered) nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1);
  const label = (d) => `${" ".repeat(d.depth)}${d.name}${nameCount.get(d.name) > 1 ? ` (${d.organizationName})` : ""}`;

  return (
    <div className="flex flex-wrap items-end gap-3" role="search" aria-label="Choose the team and the month">
      {organizations.length > 0 && (
        <Field className="w-64 gap-1">
          <FieldLabel htmlFor="team-organization" className="text-xs">Organization</FieldLabel>
          <Select value={selected.organizationId ? String(selected.organizationId) : ALL} onValueChange={(value) => go({ organizationId: value === ALL ? null : Number(value), departmentId: null })}>
            <SelectTrigger id="team-organization" aria-label="Organization">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All organizations</SelectItem>
              {organizations.map((o) => (
                <SelectItem key={o.id} value={String(o.id)}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      <Field className="w-72 gap-1">
        <FieldLabel htmlFor="team-department" className="text-xs">Department</FieldLabel>
        <Select value={selected.departmentId ? String(selected.departmentId) : ALL} onValueChange={(value) => go({ departmentId: value === ALL ? null : Number(value) })}>
          <SelectTrigger id="team-department" aria-label="Department">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{organizations.length > 0 ? "All departments" : "All my departments"}</SelectItem>
            {offered.map((d) => (
              <SelectItem key={d.id} value={String(d.id)}>
                {label(d)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field orientation="horizontal" className="w-auto items-center gap-2 pb-2">
        <Switch id="team-children" checked={selected.includeChildren} onCheckedChange={(checked) => go({ includeChildren: checked })} />
        <FieldLabel htmlFor="team-children" className="text-sm font-normal">Include child departments</FieldLabel>
      </Field>

      <div className="flex items-end gap-2">
        <Button type="button" variant="outline" size="icon" aria-label="Previous month" disabled={!canGoBack} onClick={() => go({ month: previousMonth })}>
          <ChevronLeft />
        </Button>
        <Field className="w-44 gap-1">
          <FieldLabel htmlFor="team-month" className="text-xs">Month</FieldLabel>
          <Input
            id="team-month"
            type="month"
            value={month}
            min={minMonth}
            max={lastMonth}
            onChange={(event) => {
              const value = event.target.value;
              if (/^\d{4}-\d{2}$/.test(value) && value >= minMonth && value <= lastMonth) go({ month: value });
            }}
          />
        </Field>
        <Button type="button" variant="outline" size="icon" aria-label="Next month" disabled={!canGoForward} onClick={() => go({ month: nextMonth })}>
          <ChevronRight />
        </Button>
      </div>

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          go({ q });
        }}
      >
        <Field className="w-56 gap-1">
          <FieldLabel htmlFor="team-search" className="text-xs">Search</FieldLabel>
          <Input id="team-search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Emp No or name" maxLength={60} />
        </Field>
        <Button type="submit" variant="outline" size="icon" aria-label="Search">
          <Search />
        </Button>
      </form>

      <p className="pb-2 text-sm font-medium" aria-live="polite">{monthLabel(month)}</p>
    </div>
  );
}
