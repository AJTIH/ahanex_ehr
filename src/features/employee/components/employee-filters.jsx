"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableHead, TableRow } from "@/components/ui/table";

import { STAGES, STAGE_LABELS } from "@/features/employment-category/constants/stages";

const ALL = "all";
const FORM_ID = "employee-filter-form";

// The filter row of the employee table: a second header row, one control under each column title. Applying puts the filters in
// the URL (and drops ?page=), so the SERVER runs the bounded query; nothing is filtered in the browser. `filters` is what the
// server resolved; `size` (rows that fit the screen) is carried over so applying a filter does not reset it.
// Must be rendered inside <TableHeader>. The controls belong to one <form> by id because a <form> cannot wrap table rows.
export function EmployeeFilters({ filters, organizations, departments, size, sort = null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(filters.q);
  const [organizationId, setOrganizationId] = useState(filters.organizationId ? String(filters.organizationId) : ALL);
  const [departmentId, setDepartmentId] = useState(filters.departmentId ? String(filters.departmentId) : ALL);
  const [status, setStatus] = useState(filters.status);
  const [stage, setStage] = useState(filters.stage ?? ALL);

  // Departments of different organizations can share a name: while "All organizations" is chosen, such a name carries its organization.
  const orgName = new Map(organizations.map((o) => [String(o.id), o.name]));
  const nameCount = new Map();
  for (const d of departments) nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1);
  const departmentLabel = (d) => (organizationId === ALL && nameCount.get(d.name) > 1 ? `${d.name} (${orgName.get(String(d.organizationId)) ?? "—"})` : d.name);
  const shownDepartments = organizationId === ALL ? departments : departments.filter((d) => String(d.organizationId) === organizationId);

  function go(query) {
    if (size) query.set("size", String(size));
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  // Puts the filters in the URL. `next` holds the value that just changed (state has not updated yet when a select calls this).
  function apply(next = {}) {
    const v = { q, organizationId, departmentId, status, stage, ...next };
    const query = new URLSearchParams();
    if (v.q.trim()) query.set("q", v.q.trim());
    if (v.organizationId !== ALL) query.set("organizationId", v.organizationId);
    if (v.departmentId !== ALL) query.set("departmentId", v.departmentId);
    if (v.status !== "ACTIVE") query.set("status", v.status);
    if (v.stage !== ALL) query.set("stage", v.stage);
    if (sort) {
      query.set("sort", sort.key); // a new filter keeps the chosen sort order
      query.set("dir", sort.dir);
    }
    go(query);
  }

  // The selects apply the moment one is chosen; the search applies on Enter (there is no Apply button).
  function choose(setter, key) {
    return (value) => {
      setter(value);
      apply({ [key]: value });
    };
  }

  const cell = "bg-muted/30 py-1.5 align-top font-normal";

  return (
    <TableRow className="hover:bg-transparent" aria-label="Filter the employees">
      <TableHead className={cell} colSpan={2}>
        <Input
          form={FORM_ID}
          aria-label="Search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            }
          }}
          placeholder="Emp No or name"
          maxLength={60}
          className="h-8 min-w-40"
        />
      </TableHead>
      <TableHead className={`${cell} max-md:hidden`}>
        <Select value={stage} onValueChange={choose(setStage, "stage")}>
          <SelectTrigger aria-label="Stage" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All stages</SelectItem>
            {STAGES.map((value) => (
              <SelectItem key={value} value={value}>{STAGE_LABELS[value]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableHead>
      <TableHead className={`${cell} max-lg:hidden`}>
        <Select
          value={organizationId}
          onValueChange={(value) => {
            setOrganizationId(value);
            setDepartmentId(ALL); // a department belongs to one organization
            apply({ organizationId: value, departmentId: ALL });
          }}
        >
          <SelectTrigger aria-label="Organization" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All organizations</SelectItem>
            {organizations.map((o) => (
              <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableHead>
      <TableHead className={`${cell} max-sm:hidden`}>
        <Select value={departmentId} onValueChange={choose(setDepartmentId, "departmentId")}>
          <SelectTrigger aria-label="Department" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All departments</SelectItem>
            {shownDepartments.map((d) => (
              <SelectItem key={d.id} value={String(d.id)}>{departmentLabel(d)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableHead>
      <TableHead className={`${cell} max-md:hidden`} />
      <TableHead className={cell}>
        <Select value={status} onValueChange={choose(setStatus, "status")}>
          <SelectTrigger aria-label="Status" size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ACTIVE">Active</SelectItem>
            <SelectItem value="LEFT">Left</SelectItem>
            <SelectItem value="ALL">All</SelectItem>
          </SelectContent>
        </Select>
      </TableHead>
      <TableHead className={`${cell} whitespace-nowrap`}>
        <form id={FORM_ID} onSubmit={(e) => e.preventDefault()} aria-label="Filter the employees" className="flex gap-1">
          <Button type="button" variant="outline" size="icon-sm" aria-label="Reset" title="Reset filters" onClick={() => go(new URLSearchParams())}>
            <X />
          </Button>
        </form>
      </TableHead>
    </TableRow>
  );
}
