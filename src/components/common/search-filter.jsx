"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// A search box for a server-paginated list: submitting puts ?q= in the URL (and drops ?page=), so the list is filtered
// by the SERVER query, bookmarkable, and the back button works. `keep` are other filters already in the URL to carry over.
export function SearchFilter({ initial = "", placeholder = "Search...", label = "Search", keep = {} }) {
  const router = useRouter();
  const pathname = usePathname();
  const [value, setValue] = useState(initial);

  function go(next) {
    const query = new URLSearchParams();
    for (const [key, v] of Object.entries(keep)) if (v) query.set(key, String(v));
    if (next.trim()) query.set("q", next.trim());
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  return (
    <form
      role="search"
      className="flex w-full max-w-sm items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        go(value);
      }}
    >
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label={label} className="pl-8" value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} />
      </div>
      {initial && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Clear search"
          onClick={() => {
            setValue("");
            go("");
          }}
        >
          <X />
        </Button>
      )}
      <Button type="submit" variant="outline">Search</Button>
    </form>
  );
}
