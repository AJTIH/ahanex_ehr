"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STAGES, STAGE_LABELS } from "@/features/employment-category/constants/stages";

const ALL = "all";

// Search and filters of the Renewal / Confirmation and Probation confirmation lists. Applying puts them in the URL (and drops ?page=), so the
// SERVER runs the bounded query and pages the result; nothing is filtered in the browser. `filters` is what the server resolved; `size` (rows
// that fit the screen) is carried over so a new filter does not reset it. `showStage` adds the Stage filter (renewals only).
export function DueListFilters({ filters, organizations, departments, size, showStage = false, showDue = true, dueLabel = "Due" }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(filters.q);
  const [organizationId, setOrganizationId] = useState(filters.organizationId ? String(filters.organizationId) : ALL);
  const [departmentId, setDepartmentId] = useState(filters.departmentId ? String(filters.departmentId) : ALL);
  const [stage, setStage] = useState(filters.stage ?? ALL);
  const [due, setDue] = useState(filters.due ?? "ALL");

  // Departments of different organizations can share a name: while "All organizations" is chosen, such a name carries its organization.
  const orgName = new Map(organizations.map((o) => [String(o.id), o.name]));
  const nameCount = new Map();
  for (const d of departments) nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1);
  const departmentLabel = (d) => (organizationId === ALL && nameCount.get(d.name) > 1 ? `${d.name} (${orgName.get(String(d.organizationId)) ?? "—"})` : d.name);
  const shownDepartments = organizationId === ALL ? departments : departments.filter((d) => String(d.organizationId) === organizationId);
  const active = Boolean(filters.q || filters.organizationId || filters.departmentId || filters.stage || filters.due === "OVERDUE");

  function go(query) {
    if (size) query.set("size", String(size));
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  // `next` holds the value that just changed (state has not updated yet when a select calls this).
  function apply(next = {}) {
    const v = { q, organizationId, departmentId, stage, due, ...next };
    const query = new URLSearchParams();
    if (v.q.trim()) query.set("q", v.q.trim());
    if (v.organizationId !== ALL) query.set("organizationId", v.organizationId);
    if (v.departmentId !== ALL) query.set("departmentId", v.departmentId);
    if (showStage && v.stage !== ALL) query.set("stage", v.stage);
    if (v.due !== "ALL") query.set("due", v.due);
    go(query);
  }

  function choose(setter, key) {
    return (value) => {
      setter(value);
      apply({ [key]: value });
    };
  }

  function reset() {
    setQ("");
    setOrganizationId(ALL);
    setDepartmentId(ALL);
    setStage(ALL);
    setDue("ALL");
    go(new URLSearchParams());
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Search and filter the list">
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <Input aria-label="Search" type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Emp No or name" maxLength={60} className="h-8 w-52" />
        <Button type="submit" variant="outline" size="icon-sm" aria-label="Search" title="Search">
          <Search />
        </Button>
      </form>

      {showStage && (
        <Select value={stage} onValueChange={choose(setStage, "stage")}>
          <SelectTrigger aria-label="Stage" size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All stages</SelectItem>
            {STAGES.map((value) => (
              <SelectItem key={value} value={value}>{STAGE_LABELS[value]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Select
        value={organizationId}
        onValueChange={(value) => {
          setOrganizationId(value);
          setDepartmentId(ALL); // a department belongs to one organization
          apply({ organizationId: value, departmentId: ALL });
        }}
      >
        <SelectTrigger aria-label="Organization" size="sm" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All organizations</SelectItem>
          {organizations.map((o) => (
            <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={departmentId} onValueChange={choose(setDepartmentId, "departmentId")}>
        <SelectTrigger aria-label="Department" size="sm" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All departments</SelectItem>
          {shownDepartments.map((d) => (
            <SelectItem key={d.id} value={String(d.id)}>{departmentLabel(d)}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {showDue && (
        <Select value={due} onValueChange={choose(setDue, "due")}>
          <SelectTrigger aria-label={dueLabel} size="sm" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Due and overdue</SelectItem>
            <SelectItem value="OVERDUE">Overdue only</SelectItem>
          </SelectContent>
        </Select>
      )}

      {active && (
        <Button type="button" variant="ghost" size="sm" onClick={reset}>
          <X />
          Reset
        </Button>
      )}
    </div>
  );
}
