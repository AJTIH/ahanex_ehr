"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// The filters of the Inpatient list. They live in the address bar (?station=&doctor=&q=), so the server filters, the page can be bookmarked,
// and changing a filter goes back to the first page. `current`: { stationId, doctorId, q } as read by the server.
export function InpatientFilters({ stations, doctors, current }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(current.q ?? "");

  function go(next) {
    const merged = { stationId: current.stationId, doctorId: current.doctorId, q: current.q, ...next };
    const query = new URLSearchParams();
    if (merged.stationId) query.set("station", String(merged.stationId));
    if (merged.doctorId) query.set("doctor", String(merged.doctorId));
    if (merged.q?.trim()) query.set("q", merged.q.trim());
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  const hasFilter = Boolean(current.stationId || current.doctorId || current.q);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={current.stationId ? String(current.stationId) : ALL} onValueChange={(v) => go({ stationId: v === ALL ? null : v })}>
        <SelectTrigger className="w-48" aria-label="Nursing station">
          <SelectValue placeholder="Nursing station" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All nursing stations</SelectItem>
          <SelectItem value="none">No station</SelectItem>
          {stations.map((s) => (
            <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={current.doctorId ? String(current.doctorId) : ALL} onValueChange={(v) => go({ doctorId: v === ALL ? null : v })}>
        <SelectTrigger className="w-48" aria-label="Doctor">
          <SelectValue placeholder="Doctor" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All doctors</SelectItem>
          {doctors.map((d) => (
            <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <form
        role="search"
        className="flex min-w-48 flex-1 items-center gap-1 sm:max-w-sm"
        onSubmit={(event) => {
          event.preventDefault();
          go({ q });
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search patients" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, UHID or IP no" />
        </div>
        <Button type="submit" variant="outline">Search</Button>
      </form>
      {hasFilter && (
        <Button type="button" variant="ghost" onClick={() => router.push(pathname)}>
          <X /> Clear
        </Button>
      )}
    </div>
  );
}
