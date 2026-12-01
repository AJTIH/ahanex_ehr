"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// The filter bar of the visits list. Applying puts ?from= &to= &q= &billedBy= in the URL (and drops ?page=), so the list is filtered by the
// SERVER query, bookmarkable, and the back button works. `filters` are the values the server used; `today` is the default range.
export function VisitFilters({ filters, billers, today, size = "" }) {
  const router = useRouter();
  const pathname = usePathname();
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  const [q, setQ] = useState(filters.q);
  const [billedBy, setBilledBy] = useState(filters.billedBy ? String(filters.billedBy) : ALL);

  const isDefault = filters.from === today && filters.to === today && !filters.q && !filters.billedBy;

  function apply(next) {
    const query = new URLSearchParams();
    if (size) query.set("size", String(size)); // keep the rows-per-page that fit the window
    if (next.from && next.from !== today) query.set("from", next.from);
    if (next.to && next.to !== today) query.set("to", next.to);
    if (next.q.trim()) query.set("q", next.q.trim());
    if (next.billedBy !== ALL) query.set("billedBy", next.billedBy);
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  function reset() {
    setFrom(today);
    setTo(today);
    setQ("");
    setBilledBy(ALL);
    apply({ from: today, to: today, q: "", billedBy: ALL });
  }

  return (
    <form
      role="search"
      aria-label="Filter visits"
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply({ from, to, q, billedBy });
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        From
        <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="w-40" />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        To
        <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="w-40" />
      </label>
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        Billed by
        <Select value={billedBy} onValueChange={setBilledBy}>
          <SelectTrigger className="w-44" aria-label="Billed by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Everyone</SelectItem>
            {billers.map((b) => (
              <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="relative min-w-52 flex-1 sm:max-w-xs">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search visits" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="UHID, mobile, name or visit no" />
      </div>
      <Button type="submit" variant="outline">Apply</Button>
      {!isDefault && (
        <Button type="button" variant="ghost" onClick={reset}>
          <X /> Clear
        </Button>
      )}
    </form>
  );
}
