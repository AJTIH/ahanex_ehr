"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// Filters of the audit list. Applying puts them in the URL (and drops ?page=), so the SERVER runs the bounded, indexed query;
// nothing is filtered in the browser. `filters` is what the server resolved (dates already clamped to the 90-day window).
export function AuditFilters({ filters, eventTypes, entityTypes }) {
  const router = useRouter();
  const pathname = usePathname();
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  const [eventType, setEventType] = useState(filters.eventType || ALL);
  const [entityType, setEntityType] = useState(filters.entityType || ALL);
  const [actor, setActor] = useState(filters.actor);
  const [q, setQ] = useState(filters.q);

  function apply(event) {
    event.preventDefault();
    const query = new URLSearchParams();
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    if (eventType !== ALL) query.set("eventType", eventType);
    if (entityType !== ALL) query.set("entityType", entityType);
    if (actor.trim()) query.set("actor", actor.trim());
    if (q.trim()) query.set("q", q.trim());
    router.push(`${pathname}?${query.toString()}`);
  }

  function reset() {
    router.push(pathname);
  }

  return (
    <form onSubmit={apply} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Filter the audit trail">
      <Field className="gap-1">
        <FieldLabel htmlFor="audit-from" className="text-xs">From</FieldLabel>
        <Input id="audit-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="audit-to" className="text-xs">To</FieldLabel>
        <Input id="audit-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="audit-event" className="text-xs">Event</FieldLabel>
        <Select value={eventType} onValueChange={setEventType}>
          <SelectTrigger id="audit-event" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All events</SelectItem>
            {eventTypes.map((type) => (
              <SelectItem key={type} value={type}>
                {type}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="audit-entity" className="text-xs">Record type</FieldLabel>
        <Select value={entityType} onValueChange={setEntityType}>
          <SelectTrigger id="audit-entity" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All records</SelectItem>
            {entityTypes.map((type) => (
              <SelectItem key={type} value={type}>
                {type}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="audit-actor" className="text-xs">Done by</FieldLabel>
        <Input id="audit-actor" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="User name or code" maxLength={60} />
      </Field>
      <Field className="gap-1 sm:col-span-2">
        <FieldLabel htmlFor="audit-q" className="text-xs">Description contains</FieldLabel>
        <Input id="audit-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Words in the description" maxLength={100} />
      </Field>
      <div className="flex items-end gap-2">
        <Button type="submit">Apply</Button>
        <Button type="button" variant="outline" onClick={reset}>Reset</Button>
      </div>
    </form>
  );
}
