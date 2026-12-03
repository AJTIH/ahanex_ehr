"use client";

import { useEffect, useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { addressCitySearchAction } from "../actions/patient-actions";

// The City / town box when no district is chosen yet: type two letters or more and the matching places are offered with their pincode, district
// and state; a pick calls `onPick(place)` so the form can fill the rest of the address. Typing alone (no pick) stays free text.
export function CityTypeahead({ id, value, onChange, onPick, "aria-invalid": ariaInvalid }) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState({ q: "", list: [] });
  const text = (value ?? "").trim();

  useEffect(() => {
    if (!open || text.length < 2) return undefined;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const list = await unwrapAction(addressCitySearchAction({ q: text }));
        if (current) setFound({ q: text, list });
      } catch {
        if (current) setFound({ q: text, list: [] });
      }
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text, open]);

  const list = found.q === text ? found.list : [];
  return (
    <Popover open={open && list.length > 0} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="w-full">
          <Input
            id={id}
            value={value ?? ""}
            autoComplete="off"
            maxLength={100}
            placeholder="Type to search the city / town"
            aria-invalid={ariaInvalid}
            onChange={(e) => {
              onChange(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="max-h-60 w-(--radix-popover-trigger-width) gap-0 overflow-y-auto p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target?.id === id) e.preventDefault();
        }}
      >
        {list.map((p) => (
          <button
            key={`${p.name}|${p.pincode}|${p.district}|${p.state}`}
            type="button"
            // mousedown so the input keeps focus and the pick lands before any blur/close.
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen(false);
              onPick(p);
            }}
            className="flex w-full cursor-default flex-col rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground"
          >
            <span>{p.pincode ? `${p.name} — ${p.pincode}` : p.name}</span>
            <span className="text-xs text-muted-foreground">{p.district}, {p.state}</span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
