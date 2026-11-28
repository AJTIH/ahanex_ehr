"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { shiftMonthText } from "@/features/roster/constants/roster-text";
import { RANGE_MAX_DAYS } from "@/features/roster/constants/roster-constants";
import { addDays, compareIso } from "@/features/leave-balance/rules/dates";

// Department, month or date range, and search of the duty roster. Choosing puts everything in the URL, so the SERVER loads the
// bounded grid; nothing is filtered in the browser. While there are unsaved edits (`dirty`) it refuses to navigate away from them.
// `departments` is [{ id, name, organizationId, organizationName }]; `selected` is what the page resolved:
// { departmentId, mode: "month" | "range", month: "YYYY-MM", from, to, q }.
export function RosterToolbar({ departments, selected, dirty = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const [departmentId, setDepartmentId] = useState(selected.departmentId ? String(selected.departmentId) : "");
  const [mode, setMode] = useState(selected.mode);
  const [month, setMonth] = useState(selected.month);
  const [from, setFrom] = useState(selected.from ?? "");
  const [to, setTo] = useState(selected.to ?? "");
  const [q, setQ] = useState(selected.q ?? "");

  // Departments of different organizations can share a name: that name then carries its organization.
  const nameCount = new Map();
  for (const d of departments) nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1);
  const label = (d) => (nameCount.get(d.name) > 1 ? `${d.name} (${d.organizationName})` : d.name);
  const groups = [...new Set(departments.map((d) => d.organizationName))];

  const rangeError = mode !== "range" || !from || !to ? null : compareIso(to, from) < 0 ? "The last day must not be before the first day." : compareIso(to, addDays(from, RANGE_MAX_DAYS - 1)) > 0 ? `Choose at most ${RANGE_MAX_DAYS} days.` : null;

  function go(next = {}) {
    if (dirty) {
      toast.error("Save or discard your changes first.");
      return;
    }
    const v = { departmentId, mode, month, from, to, q, ...next };
    if (!v.departmentId) return;
    const query = new URLSearchParams({ department: v.departmentId, mode: v.mode });
    if (v.mode === "month") query.set("month", v.month);
    else {
      if (!v.from || !v.to) return;
      query.set("from", v.from);
      query.set("to", v.to);
    }
    if (v.q.trim()) query.set("q", v.q.trim());
    router.push(`${pathname}?${query.toString()}`);
  }

  return (
    <div className="flex flex-wrap items-end gap-3" role="search" aria-label="Choose the roster">
      <Field className="w-64 gap-1">
        <FieldLabel htmlFor="roster-department" className="text-xs">Department</FieldLabel>
        <Select
          value={departmentId}
          onValueChange={(value) => {
            setDepartmentId(value);
            go({ departmentId: value });
          }}
        >
          <SelectTrigger id="roster-department" className="w-full" aria-label="Department">
            <SelectValue placeholder="Choose a department" />
          </SelectTrigger>
          <SelectContent>
            {groups.map((group) => (
              <SelectGroup key={group}>
                <SelectLabel>{group}</SelectLabel>
                {departments.filter((d) => d.organizationName === group).map((d) => (
                  <SelectItem key={d.id} value={String(d.id)}>{label(d)}</SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Tabs
        value={mode}
        onValueChange={(value) => {
          setMode(value);
          if (value === "month") go({ mode: value });
        }}
      >
        <TabsList aria-label="Select by">
          <TabsTrigger value="month">Month</TabsTrigger>
          <TabsTrigger value="range">Date range</TabsTrigger>
        </TabsList>
      </Tabs>

      {mode === "month" ? (
        <div className="flex items-end gap-1">
          <Button type="button" variant="outline" size="icon-sm" aria-label="Previous month" onClick={() => { const next = shiftMonthText(month, -1); setMonth(next); go({ month: next }); }}>
            <ChevronLeft />
          </Button>
          <Field className="w-40 gap-1">
            <FieldLabel htmlFor="roster-month" className="text-xs">Month</FieldLabel>
            <Input
              id="roster-month"
              type="month"
              value={month}
              onChange={(event) => {
                setMonth(event.target.value);
                if (/^\d{4}-\d{2}$/.test(event.target.value)) go({ month: event.target.value });
              }}
            />
          </Field>
          <Button type="button" variant="outline" size="icon-sm" aria-label="Next month" onClick={() => { const next = shiftMonthText(month, 1); setMonth(next); go({ month: next }); }}>
            <ChevronRight />
          </Button>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <Field className="w-40 gap-1" data-invalid={Boolean(rangeError)}>
            <FieldLabel htmlFor="roster-from" className="text-xs">From</FieldLabel>
            <Input id="roster-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </Field>
          <Field className="w-40 gap-1" data-invalid={Boolean(rangeError)}>
            <FieldLabel htmlFor="roster-to" className="text-xs">To</FieldLabel>
            <Input id="roster-to" type="date" value={to} min={from || undefined} max={from ? addDays(from, RANGE_MAX_DAYS - 1) : undefined} onChange={(event) => setTo(event.target.value)} aria-invalid={Boolean(rangeError)} />
          </Field>
          <Button type="button" size="sm" disabled={!departmentId || !from || !to || Boolean(rangeError)} onClick={() => go()}>
            Show
          </Button>
          {rangeError && <FieldError className="text-xs" errors={[{ message: rangeError }]} />}
        </div>
      )}

      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          go();
        }}
      >
        <Input aria-label="Search" type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Emp No or name" maxLength={60} className="h-8 w-48" />
        <Button type="submit" variant="outline" size="icon-sm" aria-label="Search" title="Search" disabled={!departmentId}>
          <Search />
        </Button>
      </form>
    </div>
  );
}
