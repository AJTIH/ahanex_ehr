"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// Filters of the document list. Applying puts them in the URL (and drops ?page=), so the SERVER runs the bounded query.
// The quick view (All / Expiring / Expired / Drafts / Archived) is kept as it is; the tiles above the list change it.
export function DocumentFilters({ filters, entities, masters, groups }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(filters.q);
  const [entityId, setEntityId] = useState(filters.entityId ? String(filters.entityId) : ALL);
  const [masterId, setMasterId] = useState(filters.masterId ? String(filters.masterId) : ALL);
  const [groupId, setGroupId] = useState(filters.groupId ? String(filters.groupId) : ALL);

  function go(reset) {
    const query = new URLSearchParams();
    if (filters.view !== "ALL") query.set("view", filters.view);
    if (!reset) {
      if (q.trim()) query.set("q", q.trim());
      if (entityId !== ALL) query.set("entityId", entityId);
      if (masterId !== ALL) query.set("masterId", masterId);
      if (groupId !== ALL) query.set("groupId", groupId);
    }
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  const choice = (id, label, value, onChange, items, allLabel) => (
    <Field className="gap-1">
      <FieldLabel htmlFor={id} className="text-xs">{label}</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {items.map((item) => (
            <SelectItem key={item.id} value={String(item.id)}>{item.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        go(false);
      }}
      className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1.5fr_1fr_auto]"
      aria-label="Filter the documents"
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="document-q" className="text-xs">Search</FieldLabel>
        <Input id="document-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number or title" maxLength={60} />
      </Field>
      {choice("document-owner", "Owner", entityId, setEntityId, entities.map((e) => ({ id: e.id, name: e.code })), "All owners")}
      {choice("document-category", "Category", masterId, setMasterId, masters, "All categories")}
      {choice("document-group", "Group", groupId, setGroupId, groups, "All groups")}
      <div className="flex items-end gap-2">
        <Button type="submit">Apply</Button>
        <Button type="button" variant="outline" onClick={() => go(true)}>Reset</Button>
      </div>
    </form>
  );
}
