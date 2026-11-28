"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const ALL = "all";

// Organization, department, "Include child departments" and search of the Opening balances page. Choosing puts everything in the URL (and drops ?page=), so the
// SERVER lists the employees; nothing is filtered in the browser. `selected` = { organizationId, departmentId, includeChildren, q }; `departments` is the
// depth-first list from the service ({ id, name, organizationId, depth }).
export function OpeningFilters({ selected, organizations, departments }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(selected.q ?? "");

  function go(next = {}) {
    const v = { ...selected, q, ...next };
    const query = new URLSearchParams();
    if (v.organizationId) query.set("organizationId", String(v.organizationId));
    if (v.departmentId) query.set("departmentId", String(v.departmentId));
    if (v.includeChildren === false) query.set("children", "0");
    if (String(v.q ?? "").trim()) query.set("q", String(v.q).trim());
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  const offered = selected.organizationId ? departments.filter((d) => d.organizationId === selected.organizationId) : departments;

  return (
    <form
      className="flex flex-wrap items-end gap-3"
      role="search"
      aria-label="Choose the employees"
      onSubmit={(event) => {
        event.preventDefault();
        go();
      }}
    >
      <Field className="w-64 gap-1">
        <FieldLabel htmlFor="opening-organization" className="text-xs">Organization</FieldLabel>
        <Select value={selected.organizationId ? String(selected.organizationId) : ALL} onValueChange={(value) => go({ organizationId: value === ALL ? null : Number(value), departmentId: null })}>
          <SelectTrigger id="opening-organization" aria-label="Organization">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Choose an organization</SelectItem>
            {organizations.map((o) => (
              <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field className="w-72 gap-1">
        <FieldLabel htmlFor="opening-department" className="text-xs">Department</FieldLabel>
        <Select value={selected.departmentId ? String(selected.departmentId) : ALL} onValueChange={(value) => go({ departmentId: value === ALL ? null : Number(value) })}>
          <SelectTrigger id="opening-department" aria-label="Department">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{selected.organizationId ? "Whole organization" : "Choose a department"}</SelectItem>
            {offered.map((d) => (
              <SelectItem key={d.id} value={String(d.id)}>{`${" ".repeat(d.depth)}${d.name}`}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field orientation="horizontal" className="w-auto items-center gap-2 pb-2">
        <Switch id="opening-children" checked={selected.includeChildren} onCheckedChange={(checked) => go({ includeChildren: checked })} />
        <FieldLabel htmlFor="opening-children" className="text-sm font-normal">Include child departments</FieldLabel>
      </Field>

      <Field className="w-56 gap-1">
        <FieldLabel htmlFor="opening-search" className="text-xs">Search</FieldLabel>
        <Input id="opening-search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} autoComplete="off" placeholder="Emp No or name" />
      </Field>
      <Button type="submit" variant="outline" size="icon" aria-label="Search"><Search /></Button>
      {(selected.q || selected.organizationId || selected.departmentId) && (
        <Button type="button" variant="ghost" size="sm" onClick={() => router.push(pathname)}><X />Clear</Button>
      )}
    </form>
  );
}
