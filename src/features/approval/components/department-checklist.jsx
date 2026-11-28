"use client";

import { useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

// Pick several departments of one organization. A department already held by another active workflow of the same document is shown
// but cannot be ticked (the database refuses it too).
//   departments  [{ id, name }]            the choices (already limited to the organization)
//   value        number[]                  the ticked ids
//   taken        Map<number, string>       department id -> name of the workflow that holds it
export function DepartmentChecklist({ idPrefix, departments, value, onChange, taken, disabled }) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => departments.filter((d) => d.name.toLowerCase().includes(query.trim().toLowerCase())), [departments, query]);
  const toggle = (id, on) => onChange(on ? [...value, id] : value.filter((v) => v !== id));
  return (
    <div className="flex flex-col gap-2">
      <Input aria-label="Search departments" placeholder="Search departments..." value={query} onChange={(e) => setQuery(e.target.value)} disabled={disabled} autoComplete="off" />
      <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1" aria-label="Departments">
        {shown.length === 0 && <li className="px-2 py-1.5 text-xs text-muted-foreground">No departments.</li>}
        {shown.map((d) => {
          const holder = taken.get(d.id);
          return (
            <li key={d.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
              <Checkbox id={`${idPrefix}-${d.id}`} checked={value.includes(d.id)} onCheckedChange={(c) => toggle(d.id, c === true)} disabled={disabled || Boolean(holder)} />
              <FieldLabel htmlFor={`${idPrefix}-${d.id}`} className="flex-1 text-sm font-normal">{d.name}</FieldLabel>
              {holder && <span className="truncate text-xs text-muted-foreground">in &ldquo;{holder}&rdquo;</span>}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">{value.length} selected.</p>
    </div>
  );
}

// departmentId -> workflow name, for the active DEPARTMENT workflows of a document (leaving out `exceptWorkflowId`).
export function takenDepartments(coverage, documentType, exceptWorkflowId = null) {
  const map = new Map();
  for (const c of coverage) {
    if (c.documentType === documentType && c.scope === "DEPARTMENT" && c.departmentId != null && c.workflowId !== exceptWorkflowId) map.set(c.departmentId, c.workflowName);
  }
  return map;
}
