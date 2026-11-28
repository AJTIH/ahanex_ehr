"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// Search and filters of the Balances list. Applying puts them in the URL (and drops ?page=), so the SERVER runs the bounded query and
// pages the result; nothing is filtered in the browser. `filters` is what the page resolved: { q, organizationId, departmentId, categoryId }; `size` (rows per page, when the
// window height set one) is kept in the URL.
export function LeaveBalancesFilters({ filters, organizations, departments, categories, size }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(filters.q ?? "");
  const [organizationId, setOrganizationId] = useState(filters.organizationId ? String(filters.organizationId) : ALL);
  const [departmentId, setDepartmentId] = useState(filters.departmentId ? String(filters.departmentId) : ALL);
  const [categoryId, setCategoryId] = useState(filters.categoryId ? String(filters.categoryId) : ALL);

  // Departments of different organizations can share a name: while "All organizations" is chosen, such a name carries its organization.
  const orgName = new Map(organizations.map((o) => [String(o.id), o.name]));
  const nameCount = new Map();
  for (const d of departments) nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1);
  const departmentLabel = (d) => (organizationId === ALL && nameCount.get(d.name) > 1 ? `${d.name} (${orgName.get(String(d.organizationId)) ?? "—"})` : d.name);
  const shownDepartments = organizationId === ALL ? departments : departments.filter((d) => String(d.organizationId) === organizationId);
  const active = Boolean(filters.q || filters.organizationId || filters.departmentId || filters.categoryId);

  function go(query) {
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  // `next` holds the value that just changed (state has not updated yet when a select calls this).
  function apply(next = {}) {
    const v = { q, organizationId, departmentId, categoryId, ...next };
    const query = new URLSearchParams();
    if (size) query.set("size", String(size));
    if (v.q.trim()) query.set("q", v.q.trim());
    if (v.organizationId !== ALL) query.set("organizationId", v.organizationId);
    if (v.departmentId !== ALL) query.set("departmentId", v.departmentId);
    if (v.categoryId !== ALL) query.set("categoryId", v.categoryId);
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
    setCategoryId(ALL);
    go(new URLSearchParams(size ? { size: String(size) } : {}));
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Search and filter the balances">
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

      <Select value={categoryId} onValueChange={choose(setCategoryId, "categoryId")}>
        <SelectTrigger aria-label="Employment category" size="sm" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All categories</SelectItem>
          {categories.map((c) => (
            <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {active && (
        <Button type="button" variant="ghost" size="sm" onClick={reset}>
          <X />
          Reset
        </Button>
      )}
    </div>
  );
}
