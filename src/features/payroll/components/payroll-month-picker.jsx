"use client";

import { usePathname, useRouter } from "next/navigation";
import { SearchableSelect } from "@/components/common/searchable-select";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const INDENT = " "; // an em space per level of depth, as the other department pickers

// Organization, department and month of the Payroll generation screen. Choosing puts them in the URL (and drops ?page=), so the SERVER reads the state again.
// `organizations` are only those the user's HR.PAYROLL.ACCESS covers; `departments` ([{ id, name, organizationId, depth, isActive }], depth-first) are the
// departments in that scope (an inactive one is labelled "(inactive)"), and only the CHOSEN organization's are offered; `months` ([{ value: 'YYYY-MM', label }]) are only months that have ended, newest first
// (screenOptions). Choosing another organization drops the department (it belongs to the old one). `departmentId` is null until one is chosen.
// `list` is the department list's own part of the address ({ dq, dstatus, dpage }: its search, status and page). Choosing a department keeps all three (the list
// stays as the user left it); a new month keeps the search and the status but not the page; another organization starts the list afresh.
export function PayrollMonthPicker({ organizations, departments, months, organizationId, departmentId = null, month, list = {} }) {
  const router = useRouter();
  const pathname = usePathname();

  function go(next, keep = {}) {
    const v = { organizationId, departmentId, month, ...next };
    const query = new URLSearchParams();
    if (v.organizationId) query.set("organizationId", String(v.organizationId));
    if (v.departmentId) query.set("departmentId", String(v.departmentId));
    if (v.month) query.set("month", v.month);
    for (const key of ["dq", "dstatus", "dpage"]) if (keep[key]) query.set(key, String(keep[key]));
    router.push(`${pathname}?${query.toString()}`);
  }

  const offered = departments.filter((d) => Number(d.organizationId) === Number(organizationId));
  const options = offered.map((d) => ({ value: String(d.id), label: `${INDENT.repeat(d.depth)}${d.name}${d.isActive === false ? " (inactive)" : ""}` }));

  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Choose the organization, department and month">
      <Field className="w-full gap-1 sm:w-64">
        <FieldLabel htmlFor="payroll-organization" className="text-xs">Organization</FieldLabel>
        <Select value={String(organizationId)} onValueChange={(value) => go({ organizationId: value, departmentId: null })}>
          <SelectTrigger id="payroll-organization" aria-label="Organization" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {organizations.map((o) => (
              <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="w-full gap-1 sm:w-72">
        <FieldLabel htmlFor="payroll-department" className="text-xs">Department</FieldLabel>
        <SearchableSelect
          id="payroll-department"
          aria-label="Department"
          value={departmentId ? String(departmentId) : ""}
          onValueChange={(value) => go({ departmentId: value }, list)}
          options={options}
          placeholder="Choose a department"
        />
      </Field>
      <Field className="w-full gap-1 sm:w-48">
        <FieldLabel htmlFor="payroll-month" className="text-xs">Month</FieldLabel>
        <Select value={month} onValueChange={(value) => go({ month: value }, { dq: list.dq, dstatus: list.dstatus })}>
          <SelectTrigger id="payroll-month" aria-label="Month" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {months.map((m) => (
              <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
