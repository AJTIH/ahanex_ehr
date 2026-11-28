"use client";

import {useMemo, useState} from "react";
import {useRouter} from "next/navigation";
import {Command as CommandPrimitive} from "cmdk";
import {Search} from "lucide-react";
import {Popover, PopoverAnchor, PopoverContent} from "@/components/ui/popover";
import {CommandEmpty, CommandGroup, CommandItem, CommandList} from "@/components/ui/command";
import {searchableNavItems} from "@/constants/nav";

export function TopbarSearch({moduleKeys, menuUrls = []}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  // Only destinations in modules the user may open are searchable, and a menu with its own ACCESS right only when held.
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return searchableNavItems.filter(
      (item) =>
        moduleKeys.includes(item.moduleKey) && (!item.access || menuUrls.includes(item.url)) && item.title.toLowerCase().includes(q),
    );
  }, [query, moduleKeys, menuUrls]);

  function goTo(url) {
    setOpen(false);
    setQuery("");
    router.push(url);
  }

  return (
    // The whole thing (input + results) is one cmdk Command tree so CommandInput and CommandItem
    // share context across the Popover's portal boundary — that's what wires up ArrowUp/ArrowDown
    // to move the highlighted item and Enter to select it. A plain <input> outside this tree can't
    // reach cmdk's selection state at all, even sitting visually inside the popover.
    <CommandPrimitive shouldFilter={false} className="w-full max-w-md">
      <Popover open={open && results.length > 0}>
        <PopoverAnchor asChild>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <CommandPrimitive.Input
              value={query}
              onValueChange={(value) => {
                setQuery(value);
                setOpen(true);
              }}
              onFocus={() => query && setOpen(true)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder="Search menu..."
              className="h-9 w-full rounded-full border border-input bg-background py-2 pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="w-(--radix-popover-trigger-width) p-0"
        >
          <CommandList>
            <CommandEmpty>No matching menu found.</CommandEmpty>
            <CommandGroup>
              {results.map((item) => (
                <CommandItem
                  key={item.url}
                  value={item.url}
                  onSelect={() => goTo(item.url)}
                  className="cursor-pointer gap-2"
                >
                  <item.icon className="size-4" />
                  <span>{item.title}</span>
                  {item.group && <span className="ml-auto text-xs text-muted-foreground">{item.group}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </PopoverContent>
      </Popover>
    </CommandPrimitive>
  );
}
