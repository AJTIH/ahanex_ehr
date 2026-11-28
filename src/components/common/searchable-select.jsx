"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";

const NONE_VALUE = "none";

// A select you type into: the field itself is the filter (no second search box inside the list).
// `value` / `onValueChange` use strings like <Select>; `noneLabel` adds a "none" row that maps to "none".
export function SearchableSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  noneLabel,
  disabled,
  className,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  const allOptions = useMemo(
    () => (noneLabel ? [{ value: NONE_VALUE, label: noneLabel }, ...options] : options),
    [noneLabel, options]
  );
  const selected = allOptions.find((option) => option.value === value);
  const needle = query.trim().toLowerCase();
  const filtered = needle ? allOptions.filter((option) => option.label.toLowerCase().includes(needle)) : allOptions;

  function close() {
    setOpen(false);
    setQuery("");
  }

  function choose(option) {
    if (option.disabled) return;
    onValueChange?.(option.value);
    close();
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => Math.min(index + 1, filtered.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      if (filtered[activeIndex]) choose(filtered[activeIndex]);
    } else if (event.key === "Escape" || event.key === "Tab") {
      close();
    }
  }

  return (
    <Popover open={open && !disabled} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <div className={cn("relative w-full", className)}>
          <Input
            id={id}
            ref={inputRef}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-invalid={ariaInvalid}
            aria-label={ariaLabel}
            autoComplete="off"
            disabled={disabled}
            className="pr-7"
            placeholder={selected ? selected.label : placeholder}
            value={open ? query : (selected?.label ?? "")}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
              setOpen(true);
            }}
            onKeyDown={handleKeyDown}
          />
          <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="max-h-60 w-(--radix-popover-trigger-width) gap-0 overflow-y-auto p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target === inputRef.current) event.preventDefault();
        }}
      >
        {filtered.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">No matches</p>
        ) : (
          filtered.map((option, index) => (
            <button
              key={option.value}
              type="button"
              disabled={option.disabled}
              // mousedown so the input keeps focus and the pick lands before any blur/close.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option);
              }}
              onMouseEnter={() => setActiveIndex(index)}
              className={cn(
                "flex w-full cursor-default items-center rounded-md px-2 py-1.5 text-left text-sm outline-none",
                index === activeIndex && "bg-accent text-accent-foreground",
                option.value === value && "font-medium",
                option.disabled && "cursor-not-allowed text-muted-foreground opacity-60"
              )}
            >
              {option.label}
            </button>
          ))
        )}
      </PopoverContent>
    </Popover>
  );
}
