"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { STATUS_LABELS } from "@/features/leave-application/constants/leave-application-constants";
import { FLAG_FILTER_OPTIONS, MONTH_NAMES } from "@/features/leave-application/constants/leave-filters";
import { leaveListHref, yearsOff } from "@/features/leave-application/lib/leave-list-query";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const ALL = "all";

// The filters of the Applications list. Every choice goes into the address, so the SERVER runs the scoped, bounded query; nothing is filtered in the browser.
// `data` = leaveApplicationReadService.listApplications (years, departments, leaveTypes, hodApprovalDays); `selected` = what the page resolved:
// { status, year, month, leaveTypeId, departmentId, includeChildren, flag, overdue, q }.
export function LeaveApplicationsFilters({ data, selected }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(selected.q ?? "");
  const currentYear = data.years[1]; // the list is [next year, this year, last year, ...]
  const filtered = Boolean(selected.status || selected.allYears || selected.month || selected.leaveTypeId || selected.departmentId || selected.flag || selected.overdue || selected.q);
  // The list ignores the year when All years is chosen, and under Overdue only while no year is chosen: the control then reads "All years".
  const off = yearsOff(selected);
  const shownYear = selected.year ?? data.year;
  const years = data.years.includes(shownYear) ? data.years : [...data.years, shownYear].sort((a, b) => b - a); // a year typed in the address is still offered

  // The year in the address is only the one the viewer chose (selected.year): the current year is the default and is never written by itself.
  const go = (next = {}) => router.push(leaveListHref(pathname, { ...selected, q, ...next }, currentYear));
  const pick = (key) => (value) => go({ [key]: value === ALL ? undefined : value });

  return (
    <form className="flex flex-wrap items-end gap-3" role="search" aria-label="Filter the leave applications" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <Field className="w-48 gap-1">
        <FieldLabel htmlFor="la-status" className="text-xs">Status</FieldLabel>
        <Select value={selected.status ?? ALL} onValueChange={pick("status")}>
          <SelectTrigger id="la-status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="w-32 gap-1">
        <FieldLabel htmlFor="la-year" className="text-xs">Year</FieldLabel>
        <Select value={off ? "all" : String(shownYear)} onValueChange={(value) => (value === "all" ? go({ year: undefined, allYears: true }) : go({ year: Number(value), allYears: false }))}>
          <SelectTrigger id="la-year"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All years</SelectItem>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>{y}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="w-40 gap-1">
        <FieldLabel htmlFor="la-month" className="text-xs">Month</FieldLabel>
        <Select value={selected.month ? String(selected.month) : ALL} onValueChange={(value) => go({ month: value === ALL ? undefined : Number(value) })}>
          <SelectTrigger id="la-month"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All months</SelectItem>
            {MONTH_NAMES.map((name, index) => (
              <SelectItem key={name} value={String(index + 1)}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="w-48 gap-1">
        <FieldLabel htmlFor="la-type" className="text-xs">Leave type</FieldLabel>
        <Select value={selected.leaveTypeId ? String(selected.leaveTypeId) : ALL} onValueChange={(value) => go({ leaveTypeId: value === ALL ? undefined : Number(value) })}>
          <SelectTrigger id="la-type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All leave types</SelectItem>
            {data.leaveTypes.map((type) => (
              <SelectItem key={type.id} value={String(type.id)}>{type.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="w-56 gap-1">
        <FieldLabel htmlFor="la-department" className="text-xs">Department</FieldLabel>
        <Select value={selected.departmentId ? String(selected.departmentId) : ALL} onValueChange={(value) => go({ departmentId: value === ALL ? undefined : Number(value) })}>
          <SelectTrigger id="la-department"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All departments</SelectItem>
            {data.departments.map((department) => (
              <SelectItem key={department.id} value={String(department.id)}>{`${" ".repeat(department.depth)}${department.name}`}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {selected.departmentId && (
        <Field orientation="horizontal" className="w-auto items-center gap-2 pb-2">
          <Switch id="la-children" checked={selected.includeChildren !== false} onCheckedChange={(checked) => go({ includeChildren: checked })} />
          <FieldLabel htmlFor="la-children" className="text-xs font-normal">Include child departments</FieldLabel>
        </Field>
      )}
      <Field className="w-52 gap-1">
        <FieldLabel htmlFor="la-flag" className="text-xs">Note</FieldLabel>
        <Select value={selected.flag ?? ALL} onValueChange={pick("flag")}>
          <SelectTrigger id="la-flag"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any note</SelectItem>
            {FLAG_FILTER_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field orientation="horizontal" className="w-auto items-center gap-2 pb-2">
        <Switch id="la-overdue" checked={Boolean(selected.overdue)} onCheckedChange={(checked) => go({ overdue: checked || undefined })} />
        <FieldLabel htmlFor="la-overdue" className="text-xs font-normal">Overdue only ({data.hodApprovalDays} days)</FieldLabel>
      </Field>
      <Field className="w-52 gap-1">
        <FieldLabel htmlFor="la-search" className="text-xs">Search</FieldLabel>
        <Input id="la-search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} autoComplete="off" placeholder="Emp No or name" />
      </Field>
      <Button type="submit" variant="outline" size="icon" aria-label="Run search"><Search /></Button>
      {filtered && (
        <Button type="button" variant="ghost" size="sm" onClick={() => { setQ(""); router.push(leaveListHref(pathname, {}, currentYear)); }}>
          <X />Clear
        </Button>
      )}
    </form>
  );
}
