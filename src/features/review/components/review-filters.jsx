"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";
const STATUSES = [
  { value: "ACTIVE", label: "Active" },
  { value: "LOCKED", label: "Locked" },
  { value: "DISABLED", label: "Disabled" },
];

// Filters of the access review: role, account status, name. Applying puts them in the URL, so the SERVER runs the query.
export function ReviewFilters({ filters, roleOptions }) {
  const router = useRouter();
  const pathname = usePathname();
  const [role, setRole] = useState(filters.role || ALL);
  const [status, setStatus] = useState(filters.status || ALL);
  const [q, setQ] = useState(filters.q);

  function apply(event) {
    event.preventDefault();
    const query = new URLSearchParams();
    if (role !== ALL) query.set("role", role);
    if (status !== ALL) query.set("status", status);
    if (q.trim()) query.set("q", q.trim());
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  return (
    <form onSubmit={apply} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Filter the access review">
      <Field className="gap-1">
        <FieldLabel htmlFor="review-role" className="text-xs">Role</FieldLabel>
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger id="review-role" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All roles</SelectItem>
            <SelectItem value="NONE">No role assigned</SelectItem>
            {roleOptions.map((r) => (
              <SelectItem key={r.code} value={r.code}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="review-status" className="text-xs">Account</FieldLabel>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger id="review-status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any status</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="review-q" className="text-xs">Name or code</FieldLabel>
        <Input id="review-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search users" maxLength={100} />
      </Field>
      <div className="flex items-end gap-2">
        <Button type="submit">Apply</Button>
        <Button type="button" variant="outline" onClick={() => router.push(pathname)}>
          Reset
        </Button>
      </div>
    </form>
  );
}
